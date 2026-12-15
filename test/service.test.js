import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { loadSdk, openSession } from "../dist/session.js";
import { initProject } from "../dist/project.js";
import { installStarter } from "../dist/library.js";
import { Service } from "../dist/service.js";
import { taskCommand } from "../dist/commands.js";
import { saveRun } from "../dist/engine.js";
import { saveSettings } from "../dist/tasks.js";
import { taskPath } from "../dist/tasks.js";

const pi = await loadSdk(getPackageDir());

async function fixture(t, replies, mode = "ask", viaPi = false) {
  const home = mkdtempSync(join(tmpdir(), "sinan-run-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = join(home, "pi");
  const root = join(home, "workspace");
  mkdirSync(root);
  initProject(root);
  installStarter({ provider: "fixture", id: "script" });
  const runtime = await pi.ModelRuntime.create({ authPath: join(home, "auth.json"), modelsPath: join(home, "models.json") });
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const prompts = [];
  runtime.registerProvider("fixture", {
    baseUrl: "http://127.0.0.1:1", api: "openai-completions", apiKey: "fixture",
    models: [{ id: "script", name: "Script", reasoning: false, input: ["text"], cost, contextWindow: 32000, maxTokens: 4096 }],
    streamSimple(model, context) {
      prompts.push(JSON.stringify(context.messages));
      const stream = createAssistantMessageEventStream();
      const message = { role: "assistant", api: model.api, model: model.id, provider: model.provider,
        content: [{ type: "text", text: JSON.stringify(replies.shift() ?? {}) }], timestamp: Date.now(), stopReason: "stop",
        usage: { ...cost, input: 1, totalTokens: 1, cost: { ...cost, total: 0 } } };
      stream.push({ type: "start", partial: message });
      stream.push({ type: "done", reason: "stop", message });
      stream.end();
      return stream;
    },
  });
  const service = new Service(root, pi, runtime, () => {});
  let task;
  if (viaPi) {
    saveSettings(root, { workflow: "starter", mode });
    const ui = { confirm: async () => true, notify() {} };
    await taskCommand("new Test", ui, (cmd) => service.command(cmd));
    [task] = await service.command({ action: "list" });
  } else {
    task = await service.command({ action: "create", request: { workflow: "starter", text: "Test", mode } });
    assert.equal(task.status, "confirm");
    await service.command({ action: "select", task: task.id, answer: task.confirmation });
  }
  const inspect = () => service.command({ action: "inspect", task: task.id });
  for (let i = 0; i < 300 && ((await inspect()).run.status === "running" || service.active.get(task.id).advising); i++) await delay(10);
  return { service, task, prompts, run: (await inspect()).run, dir: taskPath(root, task.id) };
}

const planned = { outcome: "planned", summary: "Plan", handoffs: { "plan-build": "Plan details" } };
const ready = { outcome: "ready", summary: "Build", handoffs: { "build-review": "Build evidence" } };
const approved = { outcome: "approved", summary: "Approved" };

test("model levels follow Pi per-model settings, global settings and supported limits", async (t) => {
  const { service } = await fixture(t, ["Ready", planned, ready, approved]);
  const dir = pi.getAgentDir();
  mkdirSync(dir, { recursive: true });
  const settings = join(dir, "settings.json");
  const model = service.runtime.getModel("fixture", "script");
  service.runtime.registerProvider("thinking", {
    baseUrl: "http://127.0.0.1:1", api: "openai-completions", apiKey: "fixture",
    models: [{ ...model, reasoning: true, thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh" } }],
  });
  const selected = async () => (await service.resources()).models.find((m) => m.provider === "thinking");
  assert.equal((await selected()).defaultEffort, "medium");
  writeFileSync(settings, JSON.stringify({ defaultThinkingLevel: "max" }));
  assert.equal((await selected()).defaultEffort, "xhigh");
  writeFileSync(settings, JSON.stringify({ defaultThinkingLevel: "high", modelThinkingLevels: { "thinking/script": "off" } }));
  const entry = await selected();
  assert.deepEqual(entry.levels, ["low", "medium", "high", "xhigh"]);
  assert.equal(entry.defaultEffort, "low");
  const plain = (await service.resources()).models.find((m) => m.provider === "fixture");
  assert.deepEqual(plain.levels, ["off"]);
  assert.equal(plain.defaultEffort, "off");
  const draft = { id: "draft", name: "Draft", provider: "fixture", model: "script", effort: "high", tools: [], skills: [] };
  const save = (value) => service.command({ action: "saveDefinition", kind: "agents", id: draft.id, value });
  await assert.rejects(save(draft), /fixture\/script does not support thinking level high/);
  await assert.rejects(save({ ...draft, provider: "missing" }), /unavailable model missing\/script/);
  await save({ ...draft, effort: "default" });
  const session = await openSession(pi, service.runtime, { root: service.root, role: "generator", agent: "generator",
    provider: entry.provider, model: entry.id, effort: entry.defaultEffort, tools: [], skills: [] });
  try { assert.equal(session.thinkingLevel, "low"); } finally { session.dispose(); }
});

test("starter API supervises, corrects a report, returns and resumes the same builder", async (t) => {
  const fix = { outcome: "changes_requested", summary: "Fix", handoffs: { "review-build": "Recheck" } };
  const { service, task, prompts, run, dir } = await fixture(t, ["Graph reviewed", {}, planned, ready, fix, ready, approved]);
  assert.equal(run.status, "waiting", run.reason);
  assert.equal(prompts.length, 7);
  assert.match(prompts[0], /human checkpoints/);
  assert.match(prompts[2], /Correct only/);
  assert.match(prompts[5], /Build evidence/);
  assert.equal(readFileSync(join(dir, "handoffs/4/review-build.md"), "utf8"), "Recheck");
  assert.equal(run.attempts.at(-1).node, "approve");
  const answer = { action: "decide", task: task.id, attempt: run.attempts.at(-1).id, outcome: "accept" };
  assert.equal((await service.command(answer)).run.status, "success");
  await assert.rejects(service.command(answer));
});

test("an invalid correction stops without repeating the job", async (t) => {
  const { run, prompts } = await fixture(t, ["Ready", {}, {}]);
  assert.equal(run.status, "blocked");
  assert.equal(prompts.length, 4);
  assert.match(prompts.at(-1), /Supervise without doing the job/);
  assert.equal(run.attempts.length, 2);
});

test("Pi starts the starter and can answer a persisted decision after reconnect", async (t) => {
  const { service, task } = await fixture(t, ["Ready", planned, ready, approved], "ask", true);
  const next = new Service(service.root, pi, service.runtime, () => {});
  next.restore();
  const ui = { select: async () => "accept", input: async () => "Approved", notify() {} };
  const send = (cmd) => next.command(cmd);
  await taskCommand(`pause ${task.id}`, ui, send);
  assert.equal((await send({ action: "list" }))[0].status, "paused");
  await taskCommand(`resume ${task.id}`, ui, send);
  await taskCommand(`answer ${task.id}`, ui, send);
  assert.equal((await send({ action: "list" }))[0].status, "success");
});

test("interrupted writes require reconciliation, and cancelling keeps files and history", async (t) => {
  const { service, task, run, dir } = await fixture(t, ["Ready", planned, ready, approved]);
  const partial = join(service.root, "partial.txt");
  writeFileSync(partial, "work in progress");
  run.attempts.push({ id: run.attempts.length + 1, state: "active", node: "build", inputs: [2] });
  run.status = "running";
  saveRun(dir, run);
  const next = new Service(service.root, pi, service.runtime, () => {});
  next.restore();
  const inspect = () => next.command({ action: "inspect", task: task.id });
  const recovered = (await inspect()).run;
  assert.equal(recovered.status, "blocked");
  assert.equal(recovered.attempts.at(-1).question.kind, "interrupted");
  assert.equal(next.sessions.size, 0);
  await next.command({ action: "cancel", task: task.id });
  assert.equal((await inspect()).run.status, "cancelled");
  assert.equal(readFileSync(partial, "utf8"), "work in progress");
  assert.match(readFileSync(join(dir, "run.json"), "utf8"), /Interrupted/);
});

test("Auto retries a routine incident only once", async (t) => {
  const retry = { action: "retry", reason: "Try the other input" };
  const { run, prompts } = await fixture(t, ["Ready", {}, {}, retry, {}, {}, retry], "auto");
  assert.equal(run.status, "blocked");
  assert.equal(prompts.length, 7);
  assert.equal(run.attempts[1].recoveries, 1);
});

test("a clarification reserves the session and detects workspace edits before resuming", async (t) => {
  const { service, task, run } = await fixture(t, ["Ready", { question: "Which file?" }, { action: "ask", reason: "Need a filename" }]);
  assert.equal(run.status, "waiting");
  writeFileSync(join(service.root, "changed"), "new");
  await service.command({ action: "resolve", task: task.id, attempt: 2, proposal: { action: "answer", reason: "changed" } });
  assert.match(run.attempts[1].question.text, /Workspace changed/);
  while (service.active.get(task.id).advising) await delay(5);
});
