import { createHash } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { id, type Agent } from "./definitions.js";
import { finish, placement, refresh, type Attempt, type Run } from "./engine.js";
import type { Settings } from "./tasks.js";

export const proposal = z.object({
  action: z.enum(["retry", "reassign", "skip", "ask", "answer"]),
  reason: z.string().trim().min(1), agent: id.optional(), outcome: z.string().optional(),
});
export type Proposal = z.infer<typeof proposal>;
export interface Question {
  kind: "clarification" | "incident" | "interrupted";
  text: string;
  suggestion?: Proposal;
  workspace?: string;
}

export function workspaceStamp(root: string) {
  const hash = createHash("sha256");
  function scan(folder: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === ".sinan") continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) scan(path);
      else {
        const stat = lstatSync(path, { bigint: true });
        hash.update(`${path}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}\n`);
      }
    }
  }
  scan(root);
  return hash.digest("hex");
}

export function automatic(mode: Settings["mode"], used: number, p: Proposal, agent: Agent, ceiling: string[]) {
  if (p.action === "answer" || p.action === "ask" || mode === "ask") return false;
  if (mode === "auto") return used < 1 && p.action === "retry";
  return used < 3 && (p.action === "skip" || agent.tools.every((tool) => ceiling.includes(tool)));
}

export function resolveQuestion(run: Run, a: Attempt, p: Proposal, actor: "user" | "automatic", agents: Agent[]) {
  if (!a.question || a.stale || a.state !== "question") throw new Error("Question is no longer pending");
  const node = placement(run, a);
  if (node.kind !== "job" || p.action === "ask") throw new Error("Expected a worker resolution");
  const clarification = a.question.kind === "clarification";
  if (clarification !== (p.action === "answer")) throw new Error("Wrong response type");
  if (p.action === "reassign" && !agents.some((agent) => agent.id === p.agent)) throw new Error("Unknown replacement agent");
  if (p.action === "skip" && !run.flow.edges.some((e) => e.from === a.node && e.outcome === p.outcome && !e.return)) {
    throw new Error("Choose a forward outcome to route around the skipped work");
  }
  (a.history ??= []).push({ question: a.question.text, ...p, actor, time: Date.now() });
  if (clarification) a.workspace = a.question.workspace;
  delete a.question;
  if (p.action === "skip") {
    a.skipped = true;
    a.state = "active";
    finish(run, a.id, { outcome: p.outcome!, actor, summary: `Skipped: ${p.reason}` });
    return;
  }
  if (p.action === "reassign") node.agent = p.agent;
  if (!clarification) a.recoveries = actor === "user" ? 0 : (a.recoveries ?? 0) + 1;
  a.state = "queued";
  refresh(run);
}

export function unattended(run: Run, mode: Settings["mode"]) {
  if (mode !== "persistent") return;
  for (const a of run.attempts) {
    if (a.stale || a.state !== "question" || !["running", "waiting"].includes(run.status)) continue;
    const node = placement(run, a);
    if (node.kind === "decision" && node.unattended) {
      finish(run, a.id, { outcome: node.unattended, actor: "automatic", summary: "Designated unattended route" });
    }
  }
}
