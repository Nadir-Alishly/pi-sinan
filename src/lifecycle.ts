import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { finish, refresh, type Run } from "./engine.js";
import type { Task } from "./tasks.js";

export function tasks(root: string): Task[] {
  const base = join(root, ".sinan/tasks");
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^[a-f0-9-]{36}$/.test(e.name))
    .flatMap((e) => {
      const file = join(base, e.name, "task.json");
      if (!existsSync(file)) return [];
      const task: Task = JSON.parse(readFileSync(file, "utf8"));
      if (task.id !== e.name) throw new Error(`Task ID mismatch: ${e.name}`);
      return [task];
    }).sort((a, b) => b.created - a.created);
}

export function ended(run: Run) {
  return ["success", "failure", "cancelled"].includes(run.status);
}

export function reconcile(dir: string, run: Run) {
  if (ended(run)) return;
  for (const a of run.attempts) {
    if (a.state !== "active") continue;
    const record = join(dir, "attempts", `${a.id}.json`);
    if (existsSync(record)) {
      const saved = JSON.parse(readFileSync(record, "utf8"));
      if (saved.id === a.id && saved.node === a.node && saved.result) {
        finish(run, a.id, saved.result);
        continue;
      }
    }
    // SDK workers live in the runner; external commands may have outlived it.
    const activity = join(dir, "activity.jsonl");
    const tools = new Set<string>();
    if (existsSync(activity)) for (const line of readFileSync(activity, "utf8").split("\n")) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row.attempt === a.id && row.event.type === "tool_execution_start") tools.add(row.event.toolName);
    }
    a.state = "question";
    a.question = {
      kind: "interrupted",
      text: `Interrupted ${a.node} without a final report. Tools started: ${[...tools].join(", ") || "none recorded"}. Inspect files and surviving commands before authorizing another attempt.`,
      suggestion: { action: "ask", reason: "Partial effects cannot be ruled out. Reconcile before retrying." },
    };
  }
  refresh(run);
}
