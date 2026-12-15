import type { ResolvedAgent } from "./definitions.js";
import { dispatch, placement, type Attempt, type Run } from "./engine.js";

export interface Work {
  run: Run;
  agents: ResolvedAgent[];
  paused?: boolean;
}

export function worker(work: Work, attempt: Attempt) {
  const node = placement(work.run, attempt);
  const agent = node.kind === "job" && work.agents.find((a) => a.id === node.agent);
  if (!agent) throw new Error(`Missing worker for ${node.id}`);
  return agent;
}

const readers = new Set(["read", "grep", "ls", "find"]);
function exclusive(agent: ResolvedAgent) {
  return agent.tools.some((tool) => !readers.has(tool));
}

// One runner owns all tasks for a workspace. Derive access from the attempts so a
// suspended or completed worker cannot leave a second, independent lock behind.
export function schedule<T extends Work>(tasks: T[]) {
  const selected: { task: T; attempt: Attempt; agent: ResolvedAgent }[] = [];
  let reading = false;
  for (const task of tasks) {
    for (const a of task.run.attempts) {
      if (a.state !== "active") continue;
      const agent = worker(task, a);
      if (exclusive(agent)) return selected;
      reading = true;
    }
  }
  for (const task of tasks) {
    if (task.paused || task.run.status !== "running") continue;
    const busy = new Set(task.run.attempts.filter((a) => a.state === "active").map((a) => worker(task, a).id));
    const reserved = new Map(task.run.attempts.filter((a) => !a.stale && (a.question || a.workspace))
      .map((a) => [worker(task, a).id, a.id]));
    for (const a of task.run.attempts) {
      if (a.state !== "queued" || a.stale) continue;
      const agent = worker(task, a);
      if (busy.has(agent.id) || (reserved.has(agent.id) && reserved.get(agent.id) !== a.id)) continue;
      const writer = exclusive(agent);
      if (writer && reading) return selected;
      dispatch(task.run, a.id);
      selected.push({ task, attempt: a, agent });
      if (writer) return selected;
      reading = true;
      busy.add(agent.id);
    }
  }
  return selected;
}
