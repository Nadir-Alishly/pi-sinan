import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkReport, jobPrompt, storeReport } from "../dist/reports.js";

for (const reviewer of ["ben", "cara"]) test(`one handoff per connection with ${reviewer} reviewing`, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sinan-reports-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const nodes = [["build", "ada"], ["test", "ben"], ["review", reviewer], ["package", "ada"]]
    .map(([id, agent]) => ({ kind: "job", id, agent }));
  const edges = nodes.slice(1).map((n) => ({ id: n.id, from: "build", outcome: "ready", to: n.id }));
  const run = { flow: { nodes, edges } }, attempt = { id: 1, node: "build" };
  edges[0].bends = [{ x: 90, y: 36 }];
  assert.doesNotMatch(jobPrompt(dir, run, { ...attempt, inputs: [] }, "Build"), /bends/);
  const check = (handoffs) => checkReport(run, attempt, JSON.stringify({ outcome: "ready", summary: "built", handoffs }));
  assert.throws(() => check({ test: "missing review" }));
  assert.throws(() => check({ test: "ok", review: " " }));
  assert.throws(() => check({ test: "ok", review: "ok", package: "same agent" }));
  const result = storeReport(dir, attempt, check({ test: "tests", review: "review" }));
  assert.deepEqual(Object.keys(result.handoffs), ["test", "review"]);
  for (const [key, path] of Object.entries(result.handoffs)) assert.equal(readFileSync(path, "utf8"), key === "test" ? "tests" : "review");
});
