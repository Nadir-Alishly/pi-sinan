import { z } from "zod";
import { general, palette } from "./job-types.js";

export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const label = z.string().trim().min(1);
const unique = z.array(label).refine((a) => new Set(a).size === a.length, "Duplicate name");
const base = z.object({ id, name: label, description: z.string().default("") });
const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Effort = typeof efforts[number];
export const agent = base.extend({
  provider: label, model: label, effort: z.enum(["default", ...efforts]).default("default"), skills: unique, tools: unique,
});
const jobType = base.extend({ description: label, color: z.enum(palette) });
export const job = base.extend({ type: id.default(general.id), outcomes: unique.refine((a) => a.length > 0, "Add an outcome") });
const node = z.object({ id, x: z.number().optional(), y: z.number().optional() });
const placement = z.discriminatedUnion("kind", [
  node.extend({ kind: z.literal("start") }),
  node.extend({ kind: z.literal("job"), job: id.optional(), agent: id.optional() }),
  node.extend({ kind: z.literal("decision"), prompt: z.string(), choices: unique, unattended: label.optional() }),
  node.extend({ kind: z.enum(["end", "success", "failure"]) }),
]);
const edge = z.object({
  id, from: id, to: id, outcome: label, return: z.boolean().optional(),
  bends: z.array(z.object({ x: z.number(), y: z.number() })).max(256).optional(),
});
export const workflow = base.extend({
  id: id.refine((key) => key !== "auto", "auto is reserved for workflow selection"),
  category: z.string().default(""), orchestrator: id.optional(),
  nodes: z.array(placement), edges: z.array(edge),
});
export const schemas = { agents: agent, types: jobType, jobs: job, workflows: workflow };
export type JobType = z.infer<typeof jobType>;
export type Agent = z.infer<typeof agent>;
export type ResolvedAgent = Agent & { effort: Effort };
export type Job = z.infer<typeof job> & { skill: string };
export type Workflow = z.infer<typeof workflow>;
export type Placement = Workflow["nodes"][number];
export type Edge = Workflow["edges"][number];
export interface Library {
  agents: Agent[];
  jobs: Job[];
  types: JobType[];
  workflows: Workflow[];
}
export interface Resources {
  models: { provider: string; providerName?: string; id: string; levels: Effort[]; defaultEffort: Effort }[];
  tools: string[];
  skills: Record<string, string>;
}

export function modelFor(a: Pick<Agent, "provider" | "model">, resources: Resources) {
  return resources.models.find((m) => m.provider === a.provider && m.id === a.model);
}

export function modelIssue(a: Agent, resources: Resources) {
  const model = modelFor(a, resources);
  if (!model) return `${a.id}: unavailable model ${a.provider}/${a.model}. Check the provider in Pi or change the model in Agents.`;
  if (a.effort !== "default" && !model.levels.includes(a.effort)) {
    return `${a.id}: ${a.provider}/${a.model} does not support thinking level ${a.effort}. Choose Pi default or a supported level in Agents.`;
  }
}

export function assigned(w: Workflow) {
  const agents = new Set<string>();
  const jobs = new Set<string>();
  if (w.orchestrator) agents.add(w.orchestrator);
  for (const n of w.nodes) {
    if (n.kind !== "job") continue;
    if (n.agent) agents.add(n.agent);
    if (n.job) jobs.add(n.job);
  }
  return { agents, jobs };
}

export function validate(w: Workflow, lib: Library, available: Resources) {
  const errors = new Set<string>();
  const starts = w.nodes.filter((n) => n.kind === "start");
  const forward = w.edges.filter((e) => !e.return);
  const nodes = new Map(w.nodes.map((n) => [n.id, n]));
  if (nodes.size !== w.nodes.length) errors.add("Duplicate placement ID");
  if (new Set(w.edges.map((e) => e.id)).size !== w.edges.length) errors.add("Duplicate connection ID");
  if (starts.length !== 1) errors.add("Use exactly one Start");
  if (!w.nodes.some((n) => ["end", "success", "failure"].includes(n.kind))) errors.add("Add an End");
  if (!w.orchestrator) errors.add("Assign an orchestrator");
  for (const key of assigned(w).agents) {
    const a = lib.agents.find((item) => item.id === key);
    if (!a) { errors.add(`Missing agent: ${key}`); continue; }
    const issue = modelIssue(a, available);
    if (issue) errors.add(issue);
    for (const tool of a.tools) if (!available.tools.includes(tool)) errors.add(`${key}: unavailable tool ${tool}`);
    for (const skill of a.skills) if (!Object.hasOwn(available.skills, skill) || !available.skills[skill].trim()) errors.add(`${key}: missing skill ${skill}`);
  }
  for (const n of w.nodes) {
    let outcomes: string[] = [];
    if (n.kind === "start") outcomes = ["start"];
    if (n.kind === "decision") {
      outcomes = n.choices;
      if (!outcomes.length || !n.prompt.trim()) errors.add(`${n.id}: incomplete Decision`);
      if (n.unattended && !outcomes.includes(n.unattended)) errors.add(`${n.id}: unknown unattended choice`);
    }
    if (n.kind === "job") {
      const definition = lib.jobs.find((j) => j.id === n.job);
      if (definition && !lib.types.some((t) => t.id === definition.type)) errors.add(`${n.id}: missing job type ${definition.type}`);
      if (!definition?.skill.trim()) errors.add(`${n.id}: missing job or skill`);
      if (!n.agent || !lib.agents.some((a) => a.id === n.agent)) errors.add(`${n.id}: assign an agent`);
      outcomes = definition?.outcomes ?? [];
    }
    const edges = w.edges.filter((e) => e.from === n.id);
    for (const key of outcomes) if (!edges.some((e) => e.outcome === key)) errors.add(`${n.id}: unconnected outcome ${key}`);
    for (const e of edges) if (!outcomes.includes(e.outcome)) errors.add(`${e.id}: unknown outcome`);
  }
  function reachable(from: string, fork?: string, choice?: string) {
    const seen = new Set([from]);
    for (const key of seen) {
      for (const e of forward) if (e.from === key && (key !== fork || e.outcome === choice)) seen.add(e.to);
    }
    return seen;
  }
  const connected = reachable(starts[0]?.id ?? "");
  for (const n of w.nodes) if (!connected.has(n.id)) errors.add(`${n.id}: disconnected`);
  for (const e of w.edges) {
    const target = nodes.get(e.to);
    if (!nodes.has(e.from) || !target || target.kind === "start") errors.add(`${e.id}: invalid connection`);
    const back = reachable(e.to).has(e.from);
    if (e.return && (!back || target?.kind !== "job")) errors.add(`${e.id}: Return must target an upstream job`);
    if (!e.return && back) errors.add(`${e.id}: cycle requires a Return`);
  }
  // A join cannot wait for two branches that require incompatible outcomes of one source.
  for (const join of w.nodes.filter((n) => n.kind === "job" || n.kind === "decision")) {
    const parents = new Set(forward.filter((e) => e.to === join.id).map((e) => e.from));
    if (parents.size < 2) continue;
    for (const fork of w.nodes) {
      const paths = forward.filter((e) => e.from === fork.id);
      const choices = new Set(paths.map((e) => e.outcome));
      if (choices.size < 2) continue;
      const possible = [...choices].some((choice) => {
        const seen = reachable(starts[0]?.id ?? "", fork.id, choice);
        return [...parents].every((p) => seen.has(p) && (p !== fork.id || paths.some((e) => e.to === join.id && e.outcome === choice)));
      });
      if (!possible) errors.add(`${join.id}: mutually exclusive inputs from ${fork.id}`);
    }
  }
  return [...errors];
}
