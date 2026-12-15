import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { Agent, Workflow } from "./definitions.js";
import type { Run } from "./engine.js";
import type { Settings, Task } from "./tasks.js";

type UI = ExtensionCommandContext["ui"];
type Send = (cmd: Record<string, unknown>) => Promise<unknown>;
type Choices = { workflows: Workflow[]; agents: Agent[]; prefs: Settings };

async function answerTask(ui: UI, send: Send, task: string): Promise<void> {
  const { task: info, run } = await send({ action: "inspect", task }) as { task: Task; run?: Run };
  if (!run) {
    const { agents, workflows } = await send({ action: "choices" }) as Choices;
    let answer;
    if (info.status === "choose") answer = await ui.select(info.selection.reason, workflows.map((w) => w.id));
    if (info.status === "confirm") {
      const details = agents.map((a) => `${a.id}: ${a.provider}/${a.model} — ${a.tools.join(", ")}`).join("\n");
      if (await ui.confirm("Confirm starter models and tools", details)) answer = info.confirmation;
    }
    if (answer) {
      const result = await send({ action: "select", task, answer }) as Task;
      if (result.status === "confirm" && info.status === "choose") return answerTask(ui, send, task);
      ui.notify(`${task}: ${result.status} — ${result.selection.reason}`, "info");
    }
    return;
  }
  const held = run.heldReturns?.[0];
  if (held) {
    if (await ui.confirm("Return limit reached", `Allow one more restart of ${run.attempts[held.target - 1].node}?`)) {
      await send({ action: "extend", task, attempt: held.target });
    }
    return;
  }
  const a = run.attempts.find((item) => item.state === "question" && !item.stale);
  if (!a) { ui.notify(run.reason ?? "No pending question", "info"); return; }
  const node = run.flow.nodes.find((n) => n.id === a.node);
  if (node?.kind === "decision") {
    const summaries = a.inputs.map((id) => run.attempts[id - 1].result?.summary).join("\n");
    const outcome = await ui.select(`${node.prompt}\n${summaries}`, node.choices);
    if (!outcome) return;
    const note = await ui.input("Optional note");
    await send({ action: "decide", task, attempt: a.id, outcome, note });
  } else if (a.question) {
    const q = a.question;
    const action = q.kind === "clarification" ? "answer" : await ui.select(`${q.text}\n${q.suggestion?.reason ?? ""}`, ["retry", "skip", "reassign"]);
    if (!action) return;
    const reason = await ui.input(action === "answer" ? q.text : "Recovery instructions / reason");
    if (!reason) return;
    const agent = action === "reassign" ? await ui.input("Replacement agent ID") : undefined;
    const outcome = action === "skip" ? await ui.select("Route via", run.flow.edges.filter((e) => e.from === a.node && !e.return).map((e) => e.outcome)) : undefined;
    await send({ action: "resolve", task, attempt: a.id, proposal: { action, reason, agent, outcome } });
  }
}

export async function taskCommand(args: string, ui: UI, send: Send) {
  const [action, ...rest] = args.trim().split(/\s+/);
  if (action === "new") {
    const text = rest.join(" ") || await ui.editor("Describe the task");
    if (!text) return;
    const request: Partial<Task["request"]> = { text };
    if (!rest.length) {
      const choices = await send({ action: "choices" }) as Choices;
      const workflow = await ui.select("Workflow", ["Project default", "auto", ...choices.workflows.map((w) => w.id)]);
      if (!workflow) return;
      if (workflow !== "Project default") request.workflow = workflow;
      const mode = await ui.select("Mode", ["ask", "auto", "persistent"]);
      if (!mode) return;
      request.mode = mode as Settings["mode"];
      request.files = (await ui.input("File paths (project-relative, absolute or ~/, comma separated, optional)"))?.split(",").map((p) => p.trim()).filter(Boolean);
    }
    const task = await send({ action: "create", request }) as Task;
    ui.notify(`${task.id}: ${task.status} — ${task.selection.reason}`, "info");
    if (["choose", "confirm"].includes(task.status)) await answerTask(ui, send, task.id);
    return;
  }
  const tasks = await send({ action: "list" }) as Task[];
  const rows = tasks.map((t) => `${t.id} ${t.status} ${t.request.text.slice(0, 80)}`);
  if (!rows.length || (action === "status" && !rest.length)) {
    ui.notify(rows.join("\n") || "Sinan is running. Start with /sinan new", "info");
    return;
  }
  const task = rest[0] ?? (await ui.select("Task", rows))?.split(" ")[0];
  if (!task) return;
  if (action === "answer") return answerTask(ui, send, task);
  if (action === "status") {
    const { run } = await send({ action: "inspect", task }) as { run?: Run };
    ui.notify(run ? [run.status, run.reason, ...run.attempts.map((a) => `${a.node}: ${a.state} ${a.result?.summary ?? a.question?.text ?? ""}`)].filter(Boolean).join("\n") : "Waiting for selection", "info");
    return;
  }
  if (action === "cancel" && !await ui.confirm("Cancel task?", "Partial file changes will remain.")) return;
  await send({ action, task });
  ui.notify(`${task}: ${action} requested`, "info");
}
