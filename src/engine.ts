import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Placement, Workflow } from "./definitions.js";
import { atomicWrite } from "./library.js";

export interface Result {
  outcome: string;
  summary: string;
  artifacts?: string[];
  handoffs?: Record<string, string>;
  actor?: "user" | "automatic";
}
export interface Attempt {
  id: number;
  node: string;
  inputs: number[];
  state: "queued" | "active" | "question" | "done";
  result?: Result;
}
export interface Run {
  flow: Workflow;
  attempts: Attempt[];
  status: "running" | "waiting" | "blocked" | "draining" | "failure" | "success";
  reason?: string;
}

export function placement(run: Run, attempt: Attempt) {
  const node = run.flow.nodes.find((n) => n.id === attempt.node);
  if (!node) throw new Error(`Missing placement ${attempt.node}`);
  return node;
}

function enqueue(run: Run, node: Placement, inputs: number[]) {
  const attempt: Attempt = {
    id: run.attempts.length + 1, node: node.id, inputs,
    state: node.kind === "decision" ? "question" : "queued",
  };
  if (node.kind === "start" || node.kind === "success" || node.kind === "failure") {
    attempt.state = "done";
    attempt.result = { outcome: node.kind, summary: node.kind };
  }
  run.attempts.push(attempt);
  return attempt;
}

function refresh(run: Run) {
  const { flow, attempts } = run;
  const current = new Map(attempts.map((a) => [a.node, a]));
  const active = attempts.some((a) => a.state === "active");
  const blocked: string[] = [];
  const failed = () => flow.nodes.some((n) => n.kind === "failure" && current.has(n.id));
  if (!failed()) {
    for (const n of flow.nodes) {
      if (current.has(n.id)) continue;
      const incoming = flow.edges.filter((e) => !e.return && e.to === n.id);
      const parents = new Set(incoming.map((e) => e.from));
      const inputs = new Set<number>();
      for (const e of incoming) {
        const source = current.get(e.from);
        if (source?.state === "done" && source.result?.outcome === e.outcome) inputs.add(source.id);
      }
      if (!inputs.size) continue;
      if (inputs.size === parents.size || n.kind === "success" || n.kind === "failure") {
        current.set(n.id, enqueue(run, n, [...inputs]));
      } else blocked.push(n.id);
    }
  }
  delete run.reason;
  if (failed()) run.status = active ? "draining" : "failure";
  else if (active || attempts.some((a) => a.state === "queued")) run.status = "running";
  else if (attempts.some((a) => a.state === "question")) run.status = "waiting";
  else if (!blocked.length && flow.nodes.some((n) => n.kind === "success" && current.has(n.id))) run.status = "success";
  else {
    run.status = "blocked";
    run.reason = blocked.length ? `Missing input for: ${blocked.join(", ")}` : "No route to an ending";
  }
}

export function begin(flow: Workflow): Run {
  const start = flow.nodes.find((n) => n.kind === "start");
  if (!start) throw new Error("No Start");
  const run: Run = { flow, attempts: [], status: "running" };
  enqueue(run, start, []);
  refresh(run);
  return run;
}

export function dispatch(run: Run, id: number) {
  const attempt = run.attempts[id - 1];
  if (run.status !== "running" || attempt?.state !== "queued") throw new Error("Attempt is not ready");
  attempt.state = "active";
  return attempt;
}

export function finish(run: Run, id: number, result: Result) {
  const a = run.attempts[id - 1];
  if (!a || (a.state !== "active" && a.state !== "question")) throw new Error("Not an open attempt");
  if (a.state === "question" && (!result.actor || !["running", "waiting"].includes(run.status))) {
    throw new Error("Decision requires an answer");
  }
  const edges = run.flow.edges.filter((e) => e.from === a.node && e.outcome === result.outcome);
  if (!edges.length) throw new Error("Undeclared or unrouted outcome");
  if (edges.some((e) => e.return)) throw new Error("Return handling is not available yet");
  a.result = result;
  a.state = "done";
  refresh(run);
}

export function saveRun(dir: string, run: Run) {
  atomicWrite(join(dir, "run.json"), JSON.stringify(run));
}

export function loadRun(dir: string): Run {
  return JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
}
