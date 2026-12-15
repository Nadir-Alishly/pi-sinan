import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { loadSdk, openSession, runTurn } from "../dist/session.js";

test("an intermediate agent_end cannot complete a turn", async () => {
  let emit;
  const session = {
    subscribe(fn) { emit = fn; return () => {}; },
    async prompt() {
      emit({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [] } });
      emit({ type: "agent_end" });
    },
  };
  await assert.rejects(runTurn(session, "job", () => {}), /settled/);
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
