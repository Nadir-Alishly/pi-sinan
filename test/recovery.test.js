import assert from "node:assert/strict";
import test from "node:test";
import { begin } from "../dist/engine.js";
import { automatic, resolveQuestion, unattended } from "../dist/recovery.js";

const agent = { id: "worker", tools: ["read", "write"] };
test("the mode, incident limit and tool ceiling bound recovery", () => {
  for (const mode of ["ask", "auto", "persistent"]) {
    for (const action of ["retry", "reassign", "skip"]) {
      for (let used = 0; used <= 4; used++) {
        const result = automatic(mode, used, { action }, agent, ["read", "write"]);
        assert.equal(result, mode === "persistent" ? used < 3 : mode === "auto" && action === "retry" && used === 0);
      }
    }
  }
  assert.equal(automatic("persistent", 0, { action: "reassign" }, agent, ["read"]), false);
});

function graph(middle) {
  return { nodes: [{ id: "start", kind: "start" }, { id: "middle", ...middle }, { id: "end", kind: "success" }],
    edges: [{ from: "start", to: "middle", outcome: "start" }, { from: "middle", to: "end", outcome: "go" }] };
}

test("only a designated Persistent decision is automatic", () => {
  for (const mode of ["ask", "auto", "persistent"]) {
    const run = begin(graph({ kind: "decision" }));
    unattended(run, mode);
    assert.equal(run.status, "waiting");
    run.flow.nodes[1].unattended = "go";
    unattended(run, mode);
    assert.equal(run.status, mode === "persistent" ? "success" : "waiting");
    if (mode === "persistent") assert.equal(run.attempts[1].result.actor, "automatic");
  }
});

test("task-local reassignment and skipped work keep their audit trail", () => {
  const original = graph({ kind: "job", agent: "first" });
  const run = begin(structuredClone(original));
  const a = run.attempts[1];
  for (const p of [{ action: "reassign", agent: "worker" }, { action: "skip", outcome: "go" }]) {
    a.state = "question";
    a.question = { kind: "incident", text: "Problem" };
    resolveQuestion(run, a, { ...p, reason: "Approved change" }, "user", [agent]);
  }
  assert.equal(original.nodes[1].agent, "first");
  assert.equal(run.flow.nodes[1].agent, "worker");
  assert.equal(a.skipped, true);
  assert.equal(a.history.length, 2);
});
