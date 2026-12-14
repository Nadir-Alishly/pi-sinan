import assert from "node:assert/strict";
import test from "node:test";
import { begin, finish } from "../dist/engine.js";
import { schedule } from "../dist/scheduler.js";

const agents = ["read", "grep", "bash", "unknown"].map((tool) => ({ id: tool, tools: [tool] }));
function task(...ids) {
  const jobs = ids.map((agent, i) => ({ id: `j${i}`, agent, kind: "job" }));
  return { agents, run: begin({
    nodes: [{ id: "start", kind: "start" }, ...jobs, { id: "done", kind: "success" }],
    edges: jobs.flatMap(({ id }) => [
      { from: "start", to: id, outcome: "start" }, { from: id, to: "done", outcome: "ok" },
    ]),
  }) };
}

test("an agent queues within a task but has independent sessions across tasks", () => {
  const one = task("read", "read"), two = task("read");
  const batch = schedule([one, two]);
  assert.deepEqual(batch.map((b) => b.attempt.id), [2, 2]);
  assert.deepEqual(schedule([one, two]), []);
  finish(one.run, 2, { outcome: "ok" });
  assert.equal(schedule([one, two])[0].attempt.id, 3);
});

test("a returning writer waits for stale readers and then runs exclusively", () => {
  const one = task("bash", "read", "grep"), two = task("unknown");
  const { nodes } = one.run.flow;
  one.run = begin({ nodes, edges: [
    { from: "start", to: "j0", outcome: "start" },
    { from: "j0", to: "j1", outcome: "ok" }, { from: "j0", to: "j2", outcome: "ok" },
    { from: "j1", to: "done", outcome: "ok" }, { from: "j2", to: "j0", outcome: "fix", return: true },
  ] });
  const tasks = [one, two];
  assert.equal(schedule(tasks)[0].agent.id, "bash");
  finish(one.run, 2, { outcome: "ok" });
  assert.equal(schedule(tasks).length, 2);
  finish(one.run, 4, { outcome: "fix" });
  assert.deepEqual(schedule(tasks), []);
  finish(one.run, 3, { outcome: "ok" });
  assert.deepEqual(schedule(tasks).map((b) => b.agent.id), ["bash"]);
  assert.deepEqual(schedule(tasks), []);
  one.run.attempts[4].state = "question";
  one.paused = true;
  assert.deepEqual(schedule([...tasks, task("read")]).map((b) => b.agent.id), ["unknown"]);
});

test("suspension reserves the session, not workspace access; pause and failure stop dispatch", () => {
  const one = task("bash", "bash"), two = task("read");
  const [first] = schedule([one, two]);
  first.attempt.state = "question";
  first.attempt.question = { kind: "clarification", text: "What scope?" };
  assert.equal(schedule([one, two])[0].task, two);
  finish(two.run, 2, { outcome: "ok" });
  first.attempt.state = "queued";
  one.paused = true;
  assert.deepEqual(schedule([one, two]), []);
  one.paused = false;
  one.run.status = "failure";
  assert.deepEqual(schedule([one, two]), []);
});
