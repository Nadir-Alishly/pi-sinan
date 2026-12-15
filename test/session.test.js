import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { loadSdk, openSession, responseFailure, runnerModels, runTurn } from "../dist/session.js";
import * as inspect from "../dist/inspect.js";

test("the runner collects enabled global Pi providers, not disabled or project extensions", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "sinan-bridge-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pi = await loadSdk(getPackageDir());
  const dir = join(root, "pi"), bridge = join(dir, "npm/node_modules/pi-claude-bridge");
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => { if (original) process.env.PI_CODING_AGENT_DIR = original; else delete process.env.PI_CODING_AGENT_DIR; });
  mkdirSync(bridge, { recursive: true });
  const settings = join(dir, "settings.json");
  writeFileSync(join(bridge, "package.json"), JSON.stringify({ name: "pi-claude-bridge", version: "1.0.0", pi: { extensions: ["./index.ts"] } }));
  writeFileSync(join(bridge, "index.ts"), `export default (pi) => {
    const cfg = { api: "openai-completions", baseUrl: "http://127.0.0.1:1", apiKey: "fixture", models: [{ id: "opus", name: "Opus", reasoning: true, input: ["text"], contextWindow: 32000, maxTokens: 2048, cost: {input:0,output:0,cacheRead:0,cacheWrite:0} }] };
    pi.registerProvider("claude-bridge", cfg); pi.registerProvider("other", cfg);
  }`);
  const fail = `export default () => { throw new Error("not enabled"); }`;
  mkdirSync(join(root, ".pi/extensions"), { recursive: true });
  writeFileSync(join(root, ".pi/extensions/other.ts"), fail);
  mkdirSync(join(dir, "extensions"));
  writeFileSync(join(dir, "extensions/disabled.ts"), fail);
  writeFileSync(settings, JSON.stringify({ packages: ["npm:pi-claude-bridge"], extensions: ["-extensions/disabled.ts"] }));
  const { runtime, warning } = await runnerModels(pi, root);
  assert.equal(warning, undefined);
  assert.ok((await runtime.getAvailable()).some((m) => m.provider === "claude-bridge" && m.id === "opus"));
  assert.ok(runtime.getModel("other", "opus"));
  writeFileSync(settings, JSON.stringify({ packages: ["npm:pi-claude-bridge"] }));
  const partial = await runnerModels(pi, root);
  assert.match(partial.warning, /global Pi extensions/);
  assert.ok(partial.runtime.getModel("other", "opus"));
  writeFileSync(settings, JSON.stringify({ packages: [{ source: "npm:pi-claude-bridge", extensions: [] }] }));
  assert.equal((await runnerModels(pi, root)).runtime.getModel("claude-bridge", "opus"), undefined);
});

test("an intermediate agent_end cannot complete a turn", async () => {
  let emit;
  const session = {
    subscribe(fn) { emit = fn; return () => {}; },
    async prompt() {
      emit({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [] } });
      emit({ type: "agent_end" });
    },
  };
  await assert.rejects(runTurn(session, "job", () => {}), /before confirming/);
});

test("a provider error explains what to do on new turns and saved incidents without revealing raw errors", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sinan-error-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const failure = { type: "message_end", message: { role: "assistant", content: [], stopReason: "error",
    errorMessage: "The ChatGPT user has reached their Subscription Sharing usage limit. private-debug-info" } };
  let emit;
  const session = { subscribe(fn) { emit = fn; return () => {}; }, async prompt() {
    emit(failure); emit({ type: "agent_settled", aborted: false });
  } };
  await assert.rejects(runTurn(session, "job", () => {}), /ChatGPT.*usage limit.*reset/i);
  const file = join(dir, "activity.jsonl");
  const row = { role: "worker", agent: "artist", attempt: 5, time: 2, event: failure };
  const log = JSON.stringify(row) + "\n";
  writeFileSync(file, log);
  const old = "Error: Pi did not finish with a settled response";
  const attempt = { id: 5, history: [{ time: 1 }], question: { kind: "incident", text: old } };
  const run = { attempts: [attempt, { ...attempt, id: 6 }, { ...attempt, history: [{ time: 3 }] }] };
  const rows = inspect.activity(dir);
  const view = inspect.inspectedRun(run, rows);
  assert.match(view.attempts[0].question.text, /ChatGPT.*usage limit.*reset/i);
  for (const other of view.attempts.slice(1)) assert.doesNotMatch(other.question.text, /usage limit/);
  assert.doesNotMatch(JSON.stringify({ rows, view }), /private-debug-info/);
  assert.equal(attempt.question.text, old);
  assert.equal(readFileSync(file, "utf8"), log);
  for (const [errorMessage, action] of [["429", /Wait/], ["invalid_api_key", /sign-in/], ["ETIMEDOUT", /connection/],
    ["insufficient_quota", /quota/], ["context_length_exceeded", /context window/], ["internal", /available in Pi/]]) {
    assert.match(responseFailure({ stopReason: "error", errorMessage }), action);
  }
  assert.equal(responseFailure({ stopReason: "stop" }), undefined);
});

test("real Pi sessions retain only the assigned role's context and tools", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "sinan-session-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.HOME = root;
  const pi = await loadSdk(getPackageDir());
  const runtime = await pi.ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: join(root, "models.json") });
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  function scripted(model) {
    const stream = createAssistantMessageEventStream();
    const message = { role: "assistant", api: model.api, model: model.id, provider: model.provider,
      content: [{ type: "text", text: "first result" }], timestamp: Date.now(), stopReason: "stop",
      usage: { ...cost, input: 7, totalTokens: 7, cost: { ...cost, total: 0 } } };
    stream.push({ type: "start", partial: message });
    stream.push({ type: "done", reason: "stop", message });
    stream.end();
    return stream;
  }
  runtime.registerProvider("scripted", {
    baseUrl: "http://127.0.0.1:1", api: "openai-completions", apiKey: "fixture",
    models: [{ id: "test", name: "Test", reasoning: false, input: ["text"], cost, contextWindow: 32000, maxTokens: 4096 }],
    streamSimple: scripted,
  });
  const config = { root, taskDir: join(root, "first"), role: "worker", agent: "ada", provider: "scripted",
    model: "test", effort: "off", tools: ["read"], skills: ["Fixture skill"] };
  const session = await openSession(pi, runtime, config);
  try {
    assert.deepEqual(session.getActiveToolNames(), ["read"]);
    assert.match(session.systemPrompt, /Fixture skill/);
    const events = [];
    assert.equal(await runTurn(session, "First job", (event) => events.push(event)), "first result");
    assert.equal(events.at(-1).type, "agent_settled");
    assert.equal(events.find((e) => e.type === "message_end" && e.message.role === "assistant").message.usage.input, 7);
  } finally { session.dispose(); }
  for (const change of [{}, { role: "selector" }, { role: "supervisor" }, { taskDir: join(root, "second") }]) {
    const reopened = await openSession(pi, runtime, { ...config, ...change });
    try {
      assert.equal(reopened.getLastAssistantText(), Object.keys(change).length ? undefined : "first result");
      if (change.role === "selector") assert.deepEqual(reopened.getActiveToolNames(), []);
    } finally { reopened.dispose(); }
  }
  for (let i = 0; i < 2; i++) {
    const generator = await openSession(pi, runtime, { ...config, role: "generator" });
    try {
      assert.deepEqual(generator.getActiveToolNames(), []);
      assert.match(generator.systemPrompt, /Fixture skill/);
      assert.equal(generator.getLastAssistantText(), undefined);
      await runTurn(generator, "Draft an agent", () => {});
    } finally { generator.dispose(); }
  }
  await assert.rejects(openSession(pi, runtime, { ...config, tools: ["unavailable"] }));
});
