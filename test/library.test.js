import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validate } from "../dist/definitions.js";
import { changeDefinition, installStarter, readLibrary, revision } from "../dist/library.js";
import { initProject } from "../dist/project.js";

const resources = { models: [{ provider: "fixture", id: "test", levels: ["off"], defaultEffort: "off" }], tools: ["read", "write", "edit"], skills: {} };

test("global library protects user edits, references and draft workflows", (t) => {
  const home = mkdtempSync(join(tmpdir(), "sinan-library-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  process.env.HOME = home;
  mkdirSync(join(home, "project"));
  initProject(join(home, "project"));
  installStarter(resources.models[0]);
  const lib = readLibrary();
  const [w] = lib.workflows;
  assert.deepEqual(validate(w, lib, resources), []);
  assert.ok(lib.agents.every((a) => a.effort === "default"));
  assert.match(validate(w, lib, { ...resources, models: [] }).join(), /builder: unavailable model fixture\/test.*Agents/);
  const [job] = lib.jobs;
  assert.throws(() => changeDefinition("jobs", job.id, null, revision(job)), /referenced/);
  changeDefinition("jobs", job.id, { ...job, skill: "My new skill" }, revision(job));
  assert.throws(() => changeDefinition("jobs", job.id, job, revision(job)), /changed/);
  installStarter(resources.models[0]);
  assert.equal(readLibrary().jobs[0].skill, "My new skill");
  const draft = structuredClone(w);
  draft.id = "draft";
  delete draft.nodes[1].agent;
  changeDefinition("workflows", "draft", draft);
  assert.match(validate(readLibrary().workflows.find((v) => v.id === "draft"), lib, resources).join(), /plan: assign/);
  assert.throws(() => changeDefinition("jobs", "../bad", job));
  const errors = () => validate(w, lib, resources).join();
  w.edges.find((e) => e.id === "review-build").return = false;
  assert.match(errors(), /cycle/);
  w.edges.pop();
  assert.match(errors(), /unconnected outcome reject/);
  lib.jobs[0].skill = "";
  assert.match(errors(), /missing job or skill/);
});

test("legacy jobs default to General and types are validated before writing", (t) => {
  const home = mkdtempSync(join(tmpdir(), "sinan-types-"));
  process.env.HOME = home;
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "project"));
  initProject(join(home, "project"));
  writeFileSync(join(home, ".sinan/jobs/old.json"), JSON.stringify({ id: "old", name: "Old", outcomes: ["ok"] }));
  const { jobs: [job], types: [general] } = readLibrary();
  assert.equal(job.type, "general");
  const type = { ...general, id: "check", name: "Check" };
  assert.throws(() => changeDefinition("types", type.id, { ...type, color: "#ffffff" }));
  const updated = { ...job, type: type.id, skill: "Verify" };
  assert.throws(() => changeDefinition("jobs", job.id, updated, revision(job)), /Unknown job type/);
  changeDefinition("types", type.id, type);
  changeDefinition("jobs", job.id, updated, revision(job));
  assert.throws(() => changeDefinition("types", type.id, null, revision(type)), /referenced/);
  assert.throws(() => changeDefinition("types", general.id, null, revision(general)), /default/);
});

test("alternative wires are valid but mutually exclusive required branches are not", () => {
  const nodes = ["a", "b", "c", "join"].map((id) => ({ id, kind: "decision", prompt: "?", choices: id === "a" ? ["yes", "no"] : ["ok"] }));
  const w = { orchestrator: "x", nodes: [{ id: "start", kind: "start" }, ...nodes, { id: "end", kind: "success" }],
    edges: [["start", "start", "a"], ["a", "yes", "b"], ["a", "no", "c"], ["b", "ok", "join"], ["c", "ok", "join"], ["join", "ok", "end"]]
      .map(([from, outcome, to], i) => ({ id: String(i), from, outcome, to })) };
  const lib = { agents: [{ id: "x", provider: "fixture", model: "test", effort: "off", tools: [], skills: [] }], jobs: [] };
  assert.match(validate(w, lib, resources).join(), /mutually exclusive/);
  w.edges.push({ id: "6", from: "a", outcome: "yes", to: "c" }, { id: "7", from: "a", outcome: "no", to: "b" });
  assert.deepEqual(validate(w, lib, resources), []);
});
