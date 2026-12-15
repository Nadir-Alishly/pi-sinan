import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";
import { assigned, id, modelFor, modelIssue, validate, type Agent, type ResolvedAgent, type Resources, type Workflow } from "./definitions.js";
import { atomicWrite, readLibrary, revision } from "./library.js";
import { attachment } from "./project.js";

const mode = z.enum(["ask", "auto", "persistent"]);
export const settingsSchema = z.object({
  mode: mode.default("ask"), workflow: id.optional(), selector: id.optional(),
  unattendedTools: z.array(z.string()).default([]), confirmedStarter: z.string().optional(),
});
export const requestSchema = z.object({
  text: z.string().trim().min(1), files: z.array(z.string()).default([]),
  workflow: id.optional(), mode: mode.optional(),
});
export const attachmentLimits = { count: 32, bytes: 25 * 1024 * 1024 };
const createRequest = requestSchema.extend({
  uploads: z.array(z.instanceof(File)).max(attachmentLimits.count).default([]),
});
export type Request = z.infer<typeof requestSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Selection = { workflow?: string; reason: string };
export type Select = (agent: ResolvedAgent, prompt: string, dir: string) => Promise<string>;

export function settings(root: string) {
  return settingsSchema.parse(JSON.parse(readFileSync(join(root, ".sinan/settings.json"), "utf8")));
}

export function saveSettings(root: string, value: Settings) {
  atomicWrite(join(root, ".sinan/settings.json"), JSON.stringify(settingsSchema.parse(value), null, 2) + "\n");
}

export function taskPath(root: string, task: string) {
  return join(root, ".sinan", "tasks", z.uuid().parse(task));
}

function resolveAgent(a: Agent, resources: Resources): ResolvedAgent {
  return { ...a, effort: a.effort === "default" ? modelFor(a, resources)!.defaultEffort : a.effort };
}

function snapshot(w: Workflow, library: ReturnType<typeof readLibrary>, resources: Resources) {
  const refs = assigned(w);
  const agents = library.agents.filter((a) => refs.agents.has(a.id)).map((a) => resolveAgent(a, resources));
  const jobs = library.jobs.filter((j) => refs.jobs.has(j.id));
  const skills = Object.fromEntries(agents.flatMap((a) => a.skills.map((s) => [s, resources.skills[s]])));
  const types = library.types.filter((t) => jobs.some((j) => j.type === t.id));
  return { workflow: w, jobs, types, agents, skills };
}
export type Snapshot = ReturnType<typeof snapshot>;

export interface Task {
  id: string;
  created: number;
  request: Request;
  mode: Settings["mode"];
  selection: Selection;
  status: "selecting" | "choose" | "confirm" | "ready" | "cancelled";
  confirmation?: string;
}

function record(dir: string, task: Task) {
  atomicWrite(join(dir, "task.json"), JSON.stringify(task, null, 2));
  return task;
}

export async function prepare(root: string, input: unknown, resources: Resources, select: Select) {
  const { uploads, ...request } = createRequest.parse(input);
  if (uploads.reduce((size, file) => size + file.size, 0) > attachmentLimits.bytes) throw new Error("Choose up to 25 MiB of files per task.");
  for (const { name } of uploads) {
    if (!name || name === "." || name === ".." || /[\\/:\x00-\x1f]/.test(name) || Buffer.byteLength(name) > 250) {
      throw new Error(`Invalid attachment file name: ${name}`);
    }
  }
  request.files = request.files.map((file) => attachment(root, file));
  const prefs = settings(root);
  const choice = request.workflow ?? prefs.workflow;
  const task: Task = {
    id: randomUUID(), created: Date.now(), request, mode: request.mode ?? prefs.mode,
    selection: { workflow: choice, reason: request.workflow ? "Explicit choice" : "Project default" },
    status: "selecting",
  };
  const dir = taskPath(root, task.id);
  mkdirSync(dir, { mode: 0o700 });
  try {
    const folder = join(dir, "attachments");
    if (uploads.length) mkdirSync(folder, { mode: 0o700 });
    for (const [i, file] of uploads.entries()) {
      const path = join(folder, `${i + 1}-${file.name}`);
      await writeFile(path, new Uint8Array(await file.arrayBuffer()), { mode: 0o600, flag: "wx" });
      request.files.push(relative(root, path));
    }
    atomicWrite(join(dir, "request.json"), JSON.stringify(request, null, 2));
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  if (!choice) task.selection = { reason: "Choose a workflow" };
  if (choice === "auto") {
    record(dir, task);
    const lib = readLibrary();
    const selector = lib.agents.find((a) => a.id === prefs.selector);
    const eligible = lib.workflows.filter((w) => !validate(w, lib, resources).length)
      .map(({ id, name, description }) => ({ id, name, description }));
    task.selection = { reason: "No clear match. Choose a workflow." };
    const issue = selector && modelIssue(selector, resources);
    if (issue) task.selection.reason = issue;
    else if (selector && eligible.length) {
      const prompt = `Select one clear match or omit workflow if uncertain. Return JSON {"workflow":"id","reason":"why"}.\n${JSON.stringify({ request: request.text, eligible })}`;
      try {
        const value = JSON.parse(await select({ ...resolveAgent(selector, resources), tools: [], skills: [] }, prompt, dir));
        const result = z.object({ workflow: id.optional(), reason: z.string().trim().min(1) }).parse(value);
        if (!result.workflow || eligible.some((w) => w.id === result.workflow)) task.selection = result;
      } catch {
        task.selection = { reason: "Automatic selection failed. Choose a workflow." };
      }
    }
  }
  if (choice === "auto") {
    const saved: Task = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
    if (saved.status === "cancelled") return saved;
  }
  return finishSelection(root, task, resources);
}

export function finishSelection(root: string, task: Task, resources: Resources, answer?: string) {
  const dir = taskPath(root, task.id);
  if (answer !== undefined) {
    const saved: Task = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
    if (saved.status !== "choose" && saved.status !== "confirm") throw new Error("Task is not waiting for selection");
    task = saved;
    if (task.status === "choose") task.selection = { workflow: id.parse(answer), reason: `${task.selection.reason} User selected ${answer}.` };
  }
  const lib = readLibrary();
  const w = lib.workflows.find((item) => item.id === task.selection.workflow);
  if (!w) return record(dir, { ...task, status: "choose" });
  for (const file of task.request.files) attachment(root, file);
  const errors = validate(w, lib, resources);
  if (errors.length) return record(dir, { ...task, status: "choose", selection: { reason: errors.join("; ") } });
  const frozen = snapshot(w, lib, resources);
  if (w.id === "starter") {
    const prefs = settings(root);
    const fingerprint = revision(frozen.agents);
    if (prefs.confirmedStarter !== fingerprint) {
      if (task.status !== "confirm" || answer !== fingerprint || task.confirmation !== fingerprint) {
        return record(dir, { ...task, status: "confirm", confirmation: fingerprint });
      }
      saveSettings(root, { ...prefs, confirmedStarter: fingerprint });
    }
  }
  atomicWrite(join(dir, "snapshot.json"), JSON.stringify(frozen, null, 2));
  return record(dir, { ...task, status: "ready" });
}
