import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Proposal, Question } from "./recovery.js";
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
  state: "queued" | "active" | "question" | "done" | "cancelled";
  result?: Result;
  stale?: number;
  replaces?: number;
  feedback?: number[];
  question?: Question;
  recoveries?: number;
  skipped?: boolean;
  workspace?: string;
  history?: (Proposal & { actor: "user" | "automatic"; question: string; time: number })[];
}
export interface Run {
  flow: Workflow;
  attempts: Attempt[];
  status: "running" | "waiting" | "blocked" | "draining" | "failure" | "success" | "cancelled";
  supervised?: boolean;
  paused?: boolean;
  endedAt?: number;
  reason?: string;
  heldReturns?: { target: number; feedback: number[] }[];
  returnLimits?: Record<string, number>;
}

export function placement(run: Run, attempt: Attempt) {
  const node = run.flow.nodes.find((n) => n.id === attempt.node);
  if (!node) throw new Error(`Missing placement ${attempt.node}`);
  return node;
}

const completed = (node: Placement) => node.kind === "end" || node.kind === "success";

function enqueue(run: Run, node: Placement, inputs: number[]) {
  const attempt: Attempt = {
    id: run.attempts.length + 1, node: node.id, inputs,
    state: node.kind === "decision" ? "question" : "queued",
  };
  if (node.kind === "start" || completed(node) || node.kind === "failure") {
    attempt.state = "done";
    attempt.result = { outcome: node.kind, summary: node.kind };
  }
  run.attempts.push(attempt);
  return attempt;
}

export function refresh(run: Run) {
  const { flow, attempts } = run;
  const current = new Map(attempts.filter((a) => !a.stale).map((a) => [a.node, a]));
  const active = attempts.some((a) => a.state === "active");
  const blocked: string[] = [];
  const failed = () => flow.nodes.some((n) => n.kind === "failure" && current.has(n.id));
  if (!failed() && !run.heldReturns?.length) {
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
      if (inputs.size === parents.size || completed(n) || n.kind === "failure") {
        current.set(n.id, enqueue(run, n, [...inputs]));
      } else blocked.push(n.id);
    }
  }
  delete run.reason;
  if (failed()) run.status = active ? "draining" : "failure";
  else if (run.heldReturns?.length) {
    run.status = "blocked";
    run.reason = "Return limit reached. Extend, redirect or stop.";
  }
  else if (attempts.some((a) => !a.stale && a.question && a.question.kind !== "clarification")) {
    run.status = "blocked";
    run.reason = "Recovery needs a decision";
  }
  else if (active || attempts.some((a) => !a.stale && a.state === "queued")) run.status = "running";
  else if (attempts.some((a) => !a.stale && a.state === "question")) run.status = "waiting";
  else if (!blocked.length && flow.nodes.some((n) => completed(n) && current.has(n.id))) run.status = "success";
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
  if (run.status !== "running" || attempt?.state !== "queued" || attempt.stale) throw new Error("Attempt is not ready");
  attempt.state = "active";
  return attempt;
}

function returnTarget(run: Run, source: Attempt, node: string) {
  const lineage = new Set([source.id]);
  for (const id of lineage) {
    const a = run.attempts[id - 1];
    if (a.node === node) return a;
    for (const input of a.inputs) lineage.add(input);
  }
  throw new Error(`No ${node} attempt in this result's inputs`);
}

function restart(run: Run, target: Attempt, source: Attempt) {
  const prior = run.attempts.find((a) => a.replaces === target.id);
  const held = run.heldReturns?.find((r) => r.target === target.id);
  const feedback = prior?.feedback ?? held?.feedback;
  if (feedback) {
    if (!feedback.includes(source.id)) feedback.push(source.id);
    return;
  }
  if (target.stale) return;
  const count = run.attempts.filter((a) => a.node === target.node && a.replaces !== undefined).length;
  if (count >= (run.returnLimits?.[target.node] ?? 3)) {
    (run.heldReturns ??= []).push({ target: target.id, feedback: [source.id] });
    return;
  }
  // Inputs always refer to earlier attempts, so one chronological pass propagates staleness.
  target.stale = target.id;
  for (const a of run.attempts) {
    if (!a.stale && a.inputs.some((id) => run.attempts[id - 1].stale === target.id)) a.stale = target.id;
  }
  const replacement = enqueue(run, placement(run, target), [...target.inputs]);
  replacement.replaces = target.id;
  replacement.feedback = [source.id];
}

export function extendReturn(run: Run, targetId: number) {
  const held = run.heldReturns?.find((r) => r.target === targetId);
  if (!held) throw new Error("No pending Return");
  const target = run.attempts[targetId - 1];
  run.heldReturns = run.heldReturns?.filter((r) => r !== held);
  const limits = run.returnLimits ??= {};
  limits[target.node] = (limits[target.node] ?? 3) + 1;
  for (const id of held.feedback) restart(run, target, run.attempts[id - 1]);
  refresh(run);
}

export function finish(run: Run, id: number, result: Result) {
  const a = run.attempts[id - 1];
  if (!a || (a.state !== "active" && a.state !== "question")) throw new Error("Not an open attempt");
  if (a.state === "question" && (a.stale || !result.actor || !["running", "waiting"].includes(run.status))) {
    throw new Error("Decision requires an answer");
  }
  const edges = run.flow.edges.filter((e) => e.from === a.node && e.outcome === result.outcome);
  if (!edges.length) throw new Error("Undeclared or unrouted outcome");
  const targets = edges.filter((e) => e.return).map((e) => returnTarget(run, a, e.to));
  a.result = result;
  a.state = "done";
  if (a.stale) {
    // Even a late pass can have useful notes, but never route a superseded result.
    const replacement = run.attempts.find((item) => item.replaces === a.stale);
    replacement?.feedback?.push(a.id);
  } else if (run.status !== "draining") {
    for (const target of targets) restart(run, target, a);
  }
  refresh(run);
}

export function saveRun(dir: string, run: Run) {
  atomicWrite(join(dir, "run.json"), JSON.stringify(run));
}

export function loadRun(dir: string): Run {
  return JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
}
