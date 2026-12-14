import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import * as pi from "@earendil-works/pi-coding-agent";
import { initProject } from "../dist/project.js";
import { installStarter } from "../dist/library.js";
import { Service } from "../dist/service.js";
import { taskPath } from "../dist/tasks.js";

async function fixture(t, replies, mode = "ask") {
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
  const task = await service.command({ action: "create", request: { workflow: "starter", text: "Test", mode } });
  assert.equal(task.status, "confirm");
  await service.command({ action: "select", task: task.id, answer: task.confirmation });
  const inspect = () => service.command({ action: "inspect", task: task.id });
  for (let i = 0; i < 300 && ((await inspect()).run.status === "running" || service.active.get(task.id).advising); i++) await delay(10);
  return { service, task, prompts, run: (await inspect()).run, dir: taskPath(root, task.id) };
}

const planned = { outcome: "planned", summary: "Plan", handoffs: { "plan-build": "Plan details" } };
const ready = { outcome: "ready", summary: "Build", handoffs: { "build-review": "Build evidence" } };
const approved = { outcome: "approved", summary: "Approved" };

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
