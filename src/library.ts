import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lockSync } from "proper-lockfile";
import { assigned, id, schemas, type Library, type Resources } from "./definitions.js";
import { directory, libraryRoot } from "./project.js";
import { general, palette } from "./job-types.js";

export function atomicWrite(path: string, content: string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

export function revision(item: unknown) {
  return createHash("sha256").update(JSON.stringify(item)).digest("hex");
}

function files(kind: keyof Library) {
  const folder = join(libraryRoot(), kind);
  return readdirSync(folder, { withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".json"))
    .map((f) => {
      const data = JSON.parse(readFileSync(join(folder, f.name), "utf8"));
      if (f.name !== `${data.id}.json`) throw new Error(`Mismatched ID in ${kind}/${f.name}`);
      return data;
    });
}

export function readLibrary(): Library {
  directory(join(libraryRoot(), "types"));
  const types = files("types").map((t) => schemas.types.parse(t));
  if (!types.some((t) => t.id === general.id)) types.unshift(general);
  return {
    types,
    agents: files("agents").map((a) => schemas.agents.parse(a)),
    jobs: files("jobs").map((j) => {
      const job = schemas.jobs.parse(j);
      const file = join(libraryRoot(), "jobs", `${job.id}.md`);
      return { ...job, skill: existsSync(file) ? readFileSync(file, "utf8") : "" };
    }),
    workflows: files("workflows").map((w) => schemas.workflows.parse(w)),
  };
}

export function changeDefinition(kind: keyof Library, key: string, value: unknown, previous?: string) {
  id.parse(key);
  if (!Object.hasOwn(schemas, kind)) throw new Error("Unknown definition type");
  const release = lockSync(libraryRoot());
  try {
    const lib = readLibrary();
    const old = lib[kind].find((item) => item.id === key);
    if ((old && revision(old)) !== previous) throw new Error("Definition changed; reload before saving");
    const base = join(libraryRoot(), kind, key);
    if (value === null) {
      if (!old) throw new Error("Missing definition");
      if (kind === "types" && (key === general.id || lib.jobs.some((j) => j.type === key))) {
        throw new Error("Cannot delete the default type or a type referenced by a job");
      }
      if ((kind === "agents" || kind === "jobs") && lib.workflows.some((w) => assigned(w)[kind].has(key))) {
        throw new Error("Definition is referenced by a workflow");
      }
      unlinkSync(`${base}.json`);
      if (kind === "jobs" && existsSync(`${base}.md`)) unlinkSync(`${base}.md`);
      return;
    }
    const item = schemas[kind].parse(value);
    if (item.id !== key) throw new Error("ID mismatch");
    if ("outcomes" in item) {
      if (!lib.types.some((t) => t.id === item.type)) throw new Error("Unknown job type");
      const skill = (value as { skill?: unknown }).skill;
      if (typeof skill !== "string" || !skill.trim()) throw new Error("Supply the job skill");
      if (!old && existsSync(`${base}.md`)) throw new Error("Skill file already exists");
      atomicWrite(`${base}.md`, skill);
    }
    atomicWrite(`${base}.json`, JSON.stringify(item, null, 2) + "\n");
  } finally { release(); }
}

export function installStarter(model: Pick<Resources["models"][number], "provider" | "id">) {
  const marker = join(libraryRoot(), ".starter-installed");
  if (existsSync(marker)) return;
  const lib = readLibrary();
  for (const type of [
    { id: "plan", name: "Planning", color: palette.Cobalt, description: "Analyze a request and plan the work." },
    { id: "build", name: "Implementation", color: palette.Verdigris, description: "Make changes in the workspace." },
    { id: "review", name: "Verification", color: palette.Gold, description: "Check the result against the request." },
  ]) {
    if (!lib.types.some((t) => t.id === type.id)) changeDefinition("types", type.id, type);
  }
  const jobs = [
    ["plan", "Plan", ["planned"], "Read the request. Describe the intended changes and checks in the handoff."],
    ["build", "Build", ["ready"], "Implement the plan and any return feedback. Hand off changed files, checks and risks."],
    ["review", "Review", ["approved", "changes_requested"], "Check changes against the request. Summarize evidence. If returning, hand off actionable findings."],
  ] as const;
  for (const [key, name, outcomes, skill] of jobs) {
    if (!lib.jobs.some((j) => j.id === key)) changeDefinition("jobs", key, { id: key, type: key, name, outcomes, skill });
  }
  for (const key of ["supervisor", "planner", "builder", "reviewer"]) {
    if (!lib.agents.some((a) => a.id === key)) changeDefinition("agents", key, {
      id: key, name: key, provider: model.provider, model: model.id, effort: "default", skills: [],
      tools: key === "builder" ? ["read", "edit", "write"] : ["read"],
    });
  }
  if (!lib.workflows.some((w) => w.id === "starter")) changeDefinition("workflows", "starter", {
    id: "starter", name: "Plan, build and review", category: "Development", orchestrator: "supervisor",
    description: "Plan a change, implement it, review the result and ask for approval.",
    nodes: [
      { id: "start", kind: "start" },
      ...jobs.map(([key], i) => ({ id: key, kind: "job", job: key, agent: ["planner", "builder", "reviewer"][i] })),
      { id: "approve", kind: "decision", prompt: "Accept the reviewed changes?", choices: ["accept", "revise", "reject"] },
      { id: "done", kind: "end" },
    ],
    edges: [
      ["start", "start", "plan"], ["plan", "planned", "build"], ["build", "ready", "review"],
      ["review", "approved", "approve"], ["review", "changes_requested", "build"],
      ["approve", "accept", "done"], ["approve", "revise", "build"], ["approve", "reject", "done"],
    ].map(([from, outcome, to]) => ({ id: outcome === "reject" ? "approve-reject" : `${from}-${to}`, from, outcome, to, return: to === "build" && from !== "plan" })),
  });
  atomicWrite(marker, "1\n");
}
