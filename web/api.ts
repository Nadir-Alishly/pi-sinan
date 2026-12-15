import type { Agent, Workflow } from "../src/definitions.js";
import type { Task, Settings, attachmentLimits } from "../src/tasks.js";

export type Summary = Omit<Task, "status"> & { status: string };
export interface Choices { root: string; agents: Agent[]; workflows: Workflow[]; prefs: Settings; attachmentLimits?: typeof attachmentLimits }

export function fileNames(task: Summary) {
  const prefix = `.sinan/tasks/${task.id}/attachments/`;
  return task.request.files.map((path) => path.replaceAll("\\", "/").startsWith(prefix)
    ? path.slice(prefix.length).replace(/^\d+-/, "") : path).join(", ");
}
export const modes = { ask: "Always Ask", auto: "Auto", persistent: "Persistent" };

if (location.hash) {
  sessionStorage.setItem("sinan", location.hash.slice(1));
  history.replaceState(null, "", "/");
}
const headers = { Authorization: `Bearer ${sessionStorage.getItem("sinan")}` };
export async function command<T = unknown>(action: string, data: object = {}, files: File[] = []): Promise<T> {
  const json = JSON.stringify({ action, ...data });
  const form = files.length ? new FormData() : undefined;
  if (form) {
    form.set("command", json);
    for (const file of files) form.append("files", file);
  }
  const res = await fetch("/command", { method: "POST", body: form ?? json,
    headers: form ? headers : { ...headers, "Content-Type": "application/json" } });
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
