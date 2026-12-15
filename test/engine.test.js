import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { begin, dispatch, finish, loadRun, saveRun } from "../dist/engine.js";

function graph() {
  const nodes = ["start", "tests", "docs", "decision", "success", "failure"].map((id) => ({
    id, kind: ["tests", "docs"].includes(id) ? "job" : id,
  }));
  const edges = [
    ["start", "start", "tests"], ["start", "start", "docs"], ["tests", "pass", "decision"],
    ["tests", "fail", "failure"], ["docs", "done", "decision"], ["docs", "not_needed", "decision"],
    ["decision", "accept", "success"], ["decision", "reject", "failure"],
  ].map(([from, outcome, to], i) => ({ id: String(i), from, outcome, to }));
  return { nodes, edges };
}

for (const order of [[2, 3], [3, 2]]) {
  test(`join accepts alternative wires in arrival order ${order}`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "sinan-engine-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const run = begin(graph());
    for (const id of order) dispatch(run, id);
    assert.throws(() => finish(run, 2, { outcome: "unknown" }));
    for (const id of order) {
      assert.equal(run.attempts.length, 3);
      finish(run, id, { outcome: id === 2 ? "pass" : "not_needed" });
      assert.throws(() => finish(run, id, { outcome: "pass" }));
    }
    assert.equal(run.status, "waiting");
    assert.deepEqual(run.attempts[3].inputs, [2, 3]);
    saveRun(dir, run);
    const restored = loadRun(dir);
    assert.throws(() => finish(restored, 4, { outcome: "accept" }));
    const answer = { outcome: "accept", actor: "user", summary: "looks good" };
    finish(restored, 4, answer);
    assert.equal(restored.status, "success");
    assert.throws(() => finish(restored, 4, answer));
  });
}

test("End completes only after required work, even for a rejected result", () => {
  const flow = graph();
  flow.nodes = flow.nodes.filter((n) => n.kind !== "failure");
  flow.nodes.find((n) => n.id === "success").kind = "end";
  for (const e of flow.edges) if (e.to === "failure" || e.from === "docs") e.to = "success";
  const run = begin(flow);
  dispatch(run, 2);
  finish(run, 2, { outcome: "fail" });
  assert.equal(run.status, "running");
  dispatch(run, 3);
  finish(run, 3, { outcome: "done" });
  assert.equal(run.status, "success");
  assert.equal(run.attempts.at(-1).result.outcome, "end");
});

test("failure drains active work without dispatching queued jobs", () => {
  for (const active of [true, false]) {
    const run = begin(graph());
    dispatch(run, 2);
    if (active) dispatch(run, 3);
    finish(run, 2, { outcome: "fail" });
    assert.throws(() => dispatch(run, 3));
    if (active) {
      assert.equal(run.status, "draining");
      finish(run, 3, { outcome: "done" });
    }
    assert.equal(run.status, "failure");
  }
});

test("success on another branch cannot conceal an unsatisfied join", () => {
  const flow = graph();
  flow.edges.push({ id: "skip", from: "docs", outcome: "skip", to: "success" });
  const run = begin(flow);
  dispatch(run, 3);
  finish(run, 3, { outcome: "skip" });
  assert.equal(run.status, "running");
  dispatch(run, 2);
  finish(run, 2, { outcome: "pass" });
  assert.equal(run.status, "blocked");
  assert.match(run.reason, /decision/);
});
