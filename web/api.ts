import type { Agent, Workflow } from "../src/definitions.js";
import type { Task, Settings } from "../src/tasks.js";

export type Summary = Omit<Task, "status"> & { status: string };
export interface Choices { root: string; agents: Agent[]; workflows: Workflow[]; prefs: Settings }
export const modes = { ask: "Always Ask", auto: "Auto", persistent: "Persistent" };

if (location.hash) {
  sessionStorage.setItem("sinan", location.hash.slice(1));
  history.replaceState(null, "", "/");
}
const headers = { Authorization: `Bearer ${sessionStorage.getItem("sinan")}`, "Content-Type": "application/json" };
export async function command<T = unknown>(action: string, data: object = {}): Promise<T> {
  const res = await fetch("/command", { method: "POST", headers, body: JSON.stringify({ action, ...data }) });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error ?? "Runner unavailable");
  return value;
}

export async function events(signal: AbortSignal, refresh: () => void) {
  const stream = await fetch("/events", { headers, signal });
  if (!stream.ok || !stream.body) throw new Error("Open /sinan in Pi to reconnect");
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) throw new Error("Disconnected from Sinan");
    buffer += value;
    const records = buffer.split("\n\n");
    buffer = records.pop()!;
    if (records.some((v) => v.startsWith("event:"))) refresh();
  }
}
