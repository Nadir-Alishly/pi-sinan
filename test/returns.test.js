import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { begin, dispatch, extendReturn, finish, loadRun, saveRun } from "../dist/engine.js";

const flow = {
  nodes: ["start", "build", "tests", "review", "other", "release", "success"].map((id) => ({
    id, kind: ["start", "success"].includes(id) ? id : "job",
  })),
  edges: [
    ["start", "start", "build"], ["start", "start", "other"], ["other", "done", "release"],
    ["build", "ready", "tests"], ["build", "ready", "review"], ["tests", "pass", "release"],
    ["review", "pass", "release"], ["tests", "fix", "build"], ["review", "fix", "build"], ["release", "done", "success"],
  ].map(([from, outcome, to], i) => ({ id: String(i), from, outcome, to, return: outcome === "fix" })),
};
function start(run, node) {
  const pending = run.attempts.find((a) => !a.stale && a.state === "queued" && a.node === node);
  return dispatch(run, pending.id).id;
}

for (const late of ["pass", "fix"]) {
  test(`late ${late} cannot replace fresh checks or duplicate a restart`, () => {
    const run = begin(flow);
    const other = start(run, "other");
    finish(run, other, { outcome: "done" });
    const original = start(run, "build");
    finish(run, original, { outcome: "ready" });
    const tests = start(run, "tests"), review = start(run, "review");
    finish(run, review, { outcome: "fix" });
    assert.equal(run.attempts.at(-1).replaces, original);
    finish(run, tests, { outcome: late });
    const replacement = run.attempts.at(-1);
    assert.deepEqual(replacement.inputs, [1]);
    assert.deepEqual(replacement.feedback, [review, tests]);
    assert.equal(run.attempts.filter((a) => a.node === "build").length, 2);
    finish(run, start(run, "build"), { outcome: "ready" });
    const newReview = start(run, "review");
    finish(run, newReview, { outcome: "pass" });
    assert.equal(run.attempts.some((a) => a.node === "release"), false);
    const newTests = start(run, "tests");
    finish(run, newTests, { outcome: "pass" });
    assert.deepEqual(run.attempts.at(-1).inputs, [other, newTests, newReview]);
    finish(run, start(run, "release"), { outcome: "done" });
    assert.equal(run.status, "success");
  });
}

test("the fourth distinct Return is held across restart until expressly extended", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sinan-return-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let run = begin(flow);
  for (let round = 1; round <= 4; round++) {
    finish(run, start(run, "build"), { outcome: "ready" });
    finish(run, start(run, "review"), { outcome: "fix" });
    saveRun(dir, run);
    run = loadRun(dir);
    assert.equal(run.status, round === 4 ? "blocked" : "running");
  }
  assert.equal(run.attempts.filter((a) => a.node === "build").length, 4);
  extendReturn(run, run.heldReturns[0].target);
  assert.equal(run.status, "running");
  assert.equal(run.attempts.at(-1).node, "build");
});
