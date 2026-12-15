import assert from "node:assert/strict";
import test from "node:test";
import { generate } from "../dist/generate.js";

const model = { provider: "test", model: "local" };
const agent = { ...model, id: "writer", name: "Writer", effort: "off", tools: ["write"], skills: [] };
const job = { id: "draft", name: "Draft", type: "general", skill: "Write a draft", outcomes: ["ready"] };
const resources = { models: [{ provider: model.provider, id: model.model, levels: ["off", "high"], defaultEffort: "high" }], tools: ["write"], skills: { format: "private skill text" } };
const lib = { agents: [{ ...agent, id: "supervisor", tools: [] }], jobs: [{ ...job, id: "old", skill: "private skill text" }], types: [{ id: "general" }], workflows: [] };
const workflow = { id: "article", name: "Article", orchestrator: "supervisor", nodes: [
  { id: "start", kind: "start" }, { id: "draft", kind: "job", agent: "writer", job: "draft" }, { id: "done", kind: "end" },
], edges: [{ id: "a", from: "start", to: "draft", outcome: "start" }, { id: "b", from: "draft", to: "done", outcome: "ready" }] };
const request = { ...model, kind: "workflows", prompt: "Create an article workflow" };
const result = { workflow, agents: [agent], jobs: [job] };

test("generation sends relevant skill instructions and metadata and returns unsaved dependencies", async () => {
  const before = structuredClone(lib);
  const drafts = await generate(request, lib, resources, async (selected, instructions, prompt) => {
    assert.deepEqual(selected, resources.models[0]);
    assert.deepEqual(JSON.parse(prompt).model.levels, selected.levels);
    assert.equal(instructions.length, 3);
    assert.match(instructions.at(-1), /orchestrator/);
    assert.doesNotMatch(prompt, /private skill text/);
    assert.equal(JSON.parse(prompt).jobs[0].id, "old");
    return JSON.stringify(result);
  });
  assert.deepEqual(lib, before);
  assert.equal(drafts.workflow.nodes[1].x, 288);
  assert.equal(drafts.agents[0].id, "writer");
  const implicit = await generate({ ...request, kind: "agents" }, lib, resources, async () => JSON.stringify({ ...agent, effort: undefined }));
  assert.equal(implicit.agents[0].effort, "default");
  assert.equal(drafts.jobs[0].skill, job.skill);
  for (const [kind, value] of [["agents", agent], ["jobs", job]]) {
    const single = await generate({ ...request, kind }, lib, resources, async () => JSON.stringify(value));
    assert.equal(single[kind][0].id, value.id);
  }
});

test("generation rejects unavailable models before inference and invalid, unsafe or conflicting drafts", async () => {
  for (const change of [{ model: "unknown" }, { prompt: " " }, { kind: "../jobs" }]) {
    let called = false;
    await assert.rejects(generate({ ...request, ...change }, lib, resources, async () => { called = true; }));
    assert.equal(called, false);
  }
  for (const value of [null, { ...result, agents: [] }, { ...result, jobs: [] }, { ...result, agents: [agent, agent] },
    { ...result, agents: [{ ...agent, effort: "max" }] }, { ...result, agents: [{ ...agent, tools: ["bash"] }] }, { ...result, agents: [{ ...agent, skills: ["unknown"] }] },
    { ...result, jobs: [{ ...job, skill: " " }] }, { ...result, jobs: [{ ...job, type: "missing" }] },
    { ...result, jobs: [{ ...job, id: "old" }] }, { ...result, workflow: { ...workflow, edges: [] } }]) {
    await assert.rejects(generate(request, lib, resources, async () => JSON.stringify(value)));
  }
  await assert.rejects(generate(request, lib, resources, async () => "not json"), /valid JSON/);
});
