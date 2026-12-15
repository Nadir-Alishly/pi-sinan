import { readFileSync } from "node:fs";
import { z } from "zod";
import { agent, assigned, job, modelFor, modelIssue, validate, workflow, type Library, type Resources } from "./definitions.js";
import { newPosition } from "./geometry.js";

const request = z.object({
  kind: z.enum(["agents", "jobs", "workflows"]), prompt: z.string().trim().min(1).max(16000),
  provider: z.string().min(1), model: z.string().min(1),
});
const jobDraft = job.extend({ skill: z.string().trim().min(1) });
const bundle = z.object({
  workflow: workflow.optional(), agents: z.array(agent).default([]), jobs: z.array(jobDraft).default([]),
});
export type Drafts = z.infer<typeof bundle>;

function skill(name: string) {
  return readFileSync(new URL(`../skills/sinan-${name}/SKILL.md`, import.meta.url), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
}

export async function generate(input: unknown, lib: Library, resources: Resources,
  ask: (selected: Resources["models"][number], instructions: string[], prompt: string) => Promise<string>): Promise<Drafts> {
  const { kind, prompt, provider, model } = request.parse(input);
  const selected = modelFor({ provider, model }, resources);
  if (!selected) throw new Error(`Unavailable model ${provider}/${model}. Choose an available Pi model.`);
  const graph = kind === "workflows";
  const instructions = graph ? [skill("agent"), skill("job"), skill("workflow")] : [skill(kind.slice(0, -1))];
  const raw = await ask(selected, instructions, JSON.stringify({
    request: prompt, kind, model: { provider, model, levels: selected.levels }, reservedIds: lib[kind].map((v) => v.id),
    types: kind === "agents" ? undefined : lib.types,
    tools: kind === "jobs" ? undefined : resources.tools,
    skills: kind === "jobs" ? undefined : Object.keys(resources.skills),
    agents: graph ? lib.agents : undefined,
    jobs: graph ? lib.jobs.map(({ skill, ...metadata }) => metadata) : undefined,
  }));
  let json;
  try { json = JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")); }
  catch { throw new Error("The model did not return valid JSON. No definitions were saved."); }
  const parsed = bundle.safeParse(graph ? json : { [kind]: [json] });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(`Invalid draft at ${first.path.join(".")}: ${first.message}`);
  }
  const drafts = parsed.data;
  const w = drafts.workflow;
  if (graph && !w) throw new Error("Missing generated workflow");
  const refs = w && assigned(w);
  for (const group of ["agents", "jobs"] as const) {
    const ids = new Set(lib[group].map((v) => v.id));
    for (const item of drafts[group]) {
      if (ids.has(item.id)) throw new Error(`Duplicate ${group} ID: ${item.id}`);
      if (refs && !refs[group].has(item.id)) throw new Error(`Unreferenced draft: ${item.id}`);
      ids.add(item.id);
    }
  }
  for (const a of drafts.agents) {
    const issue = modelIssue(a, resources);
    if (issue) throw new Error(issue);
    if (a.tools.some((t) => !resources.tools.includes(t)) ||
      a.skills.some((s) => !Object.hasOwn(resources.skills, s))) throw new Error(`Unavailable skill or tool for ${a.id}`);
  }
  for (const j of drafts.jobs) if (!lib.types.some((t) => t.id === j.type)) throw new Error(`Unknown job type: ${j.type}`);
  if (w) {
    if (lib.workflows.some((v) => v.id === w.id)) throw new Error(`Duplicate workflow ID: ${w.id}`);
    if (w.nodes.some((n) => n.kind === "success" || n.kind === "failure")) throw new Error("Generated workflows must use End");
    w.nodes.forEach((n, i) => Object.assign(n, newPosition(i)));
    for (const e of w.edges) delete e.bends;
    const errors = validate(w, { ...lib, jobs: [...lib.jobs, ...drafts.jobs], agents: [...lib.agents, ...drafts.agents] }, resources);
    if (errors.length) throw new Error(`Invalid generated workflow: ${errors.join("; ")}`);
  }
  return drafts;
}
