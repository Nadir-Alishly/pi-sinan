import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { Run } from "./engine.js";
import { id } from "./definitions.js";

export interface Activity {
  time: number;
  role: string;
  agent: string;
  attempt?: number;
  label: string;
  text: string;
}

export function activity(dir: string): Activity[] {
  const file = join(dir, "activity.jsonl");
  if (!existsSync(file)) return [];
  const rows: Activity[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const { time, role, agent, attempt } = row;
    const event: AgentSessionEvent = row.event;
    const entry = { time, role, agent, attempt };
    if (event.type === "message_end") {
      const m = event.message;
      if (m.role !== "assistant" && m.role !== "user" && m.role !== "toolResult") continue;
      const text = typeof m.content === "string" ? m.content : m.content.flatMap((p) => p.type === "text" ? [p.text] : []).join("\n");
      if (text) rows.push({ ...entry, label: m.role, text });
    } else if (event.type === "tool_execution_start" || event.type === "tool_execution_end") {
      rows.push({ ...entry, label: event.toolName, text: event.type === "tool_execution_start" ? "Started" : event.isError ? "Failed" : "Finished" });
    }
  }
  return rows;
}

export function documents(dir: string, run: Run) {
  const files: Record<string, string> = {};
  for (const attempt of run.attempts) {
    for (const key of Object.keys(attempt.result?.handoffs ?? {})) {
      const path = join(dir, "handoffs", String(attempt.id), `${id.parse(key)}.md`);
      files[`${attempt.id}/${key}`] = lstatSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : "File unavailable";
    }
  }
  return files;
}
