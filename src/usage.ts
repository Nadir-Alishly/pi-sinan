import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { revision } from "./library.js";
import { tasks } from "./lifecycle.js";
import { taskPath } from "./tasks.js";

export interface Usage {
  time: number;
  agent: string;
  role: string;
  tokens: number;
  cost: number | null;
}

export function taskUsage(dir: string): Usage[] {
  const file = join(dir, "activity.jsonl");
  if (!existsSync(file)) return [];
  const seen = new Set<string>();
  const rows: Usage[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const { event, agent, role, attempt } = row;
    if (event.type !== "message_end") continue;
    const msg = event.message;
    if (msg.role !== "assistant" && msg.role !== "toolResult") continue;
    const usage = msg.usage;
    if (!usage) continue;
    const key = revision([agent, role, attempt, msg.responseId || msg.toolCallId || msg]);
    if (seen.has(key)) continue;
    seen.add(key);
    const tokens = usage.totalTokens ?? (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    const total = usage.cost?.total;
    const cost = Number.isFinite(total) && (total > 0 || row.priced === true) ? total : null;
    rows.push({ time: msg.timestamp ?? row.time, agent, role, tokens, cost });
  }
  return rows;
}

export function projectUsage(root: string) {
  return tasks(root).flatMap((task) => taskUsage(taskPath(root, task.id)));
}
