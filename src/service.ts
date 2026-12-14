import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Agent, Resources } from "./definitions.js";
import { automatic, proposal, resolveQuestion, unattended, workspaceStamp, type Question } from "./recovery.js";
import { begin, extendReturn, finish, placement, refresh, saveRun, type Attempt } from "./engine.js";
import { checkReport, jobPrompt, storeReport } from "./reports.js";
import { schedule, type Work } from "./scheduler.js";
import { openSession, runTurn, type loadSdk, type SessionConfig } from "./session.js";
import { finishSelection, prepare, settings, taskPath, type Snapshot, type Task } from "./tasks.js";

interface Execution extends Work {
  task: Task;
  dir: string;
  snapshot: Snapshot;
  advising?: boolean;
}

type SDK = Awaited<ReturnType<typeof loadSdk>>;

export class Service {
  readonly active = new Map<string, Execution>();
  readonly sessions = new Map<string, AgentSession>();
  constructor(readonly root: string, readonly pi: SDK, readonly runtime: ModelRuntime, readonly notify: () => void) {}

  async resources(): Promise<Resources> {
    const models = (await this.runtime.getAvailable()).map(({ provider, id }) => ({ provider, id }));
    const { skills } = this.pi.loadSkills({ cwd: this.root, agentDir: this.pi.getAgentDir(), skillPaths: [], includeDefaults: true });
    return { models, tools: ["read", "ls", "grep", "find", "bash", "edit", "write"],
      skills: Object.fromEntries(skills.map((s) => [s.name, readFileSync(s.filePath, "utf8")])) };
  }

  async turn(dir: string, role: SessionConfig["role"], agent: Agent, prompt: string, skills: Record<string, string>, attempt?: number) {
    const session = await openSession(this.pi, this.runtime, {
      ...agent, role, root: this.root, taskDir: dir, agent: agent.id,
      skills: agent.skills.map((s) => skills[s]),
    });
    const key = `${dir}:${role}:${agent.id}`;
    this.sessions.set(key, session);
    try {
      return await runTurn(session, prompt, (event) => {
        if (!["message_end", "tool_execution_start", "tool_execution_end", "agent_settled"].includes(event.type)) return;
        appendFileSync(join(dir, "activity.jsonl"), JSON.stringify({ time: Date.now(), role, agent: agent.id, attempt, event }) + "\n", { mode: 0o600 });
        this.notify();
      });
    } finally {
      this.sessions.delete(key);
      session.dispose();
    }
  }

  async create(input: unknown) {
    const task = await prepare(this.root, input, await this.resources(), (agent, prompt, dir) =>
      this.turn(dir, "selector", agent, prompt, {}));
    return this.launch(task);
  }

  async select(taskId: string, answer: string) {
    const dir = taskPath(this.root, taskId);
    const task = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
    return this.launch(finishSelection(this.root, task, await this.resources(), answer));
  }

  launch(task: Task) {
    if (task.status === "ready") {
      const dir = taskPath(this.root, task.id);
      const snapshot: Snapshot = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8"));
      const work: Execution = { task, dir, snapshot, agents: snapshot.agents, run: begin(structuredClone(snapshot.workflow)), paused: true };
      this.active.set(task.id, work);
      this.persist(work);
      void this.supervise(work);
    }
    this.notify();
    return task;
  }

  async supervise(work: Execution) {
    const { snapshot, dir } = work;
    const supervisor = snapshot.agents.find((a) => a.id === snapshot.workflow.orchestrator)!;
    try {
      await this.turn(dir, "supervisor", { ...supervisor, tools: [] },
        `Read this workflow before dispatch. Summarize its routing, joins, returns and human checkpoints. Do not perform any jobs.\n${JSON.stringify(snapshot.workflow)}`, snapshot.skills);
      work.paused = false;
    } catch (error) {
      work.run.reason = `Supervisor could not start: ${String(error)}`;
      work.run.status = "blocked";
    }
    this.persist(work);
    this.pump();
  }

  persist(work: Execution) {
    const records = join(work.dir, "attempts");
    mkdirSync(records, { recursive: true, mode: 0o700 });
    for (const a of work.run.attempts) {
      const file = join(records, `${a.id}.json`);
      if (a.state === "done" && !existsSync(file)) writeFileSync(file, JSON.stringify(a), { flag: "wx", mode: 0o600 });
    }
    saveRun(work.dir, work.run);
    this.notify();
  }

  pump() {
    for (const work of this.active.values()) {
      if (work.paused) continue;
      if (work.task.mode === "persistent" && work.run.attempts.some((a) => a.state === "question" && !a.question)) {
        unattended(work.run, work.task.mode);
        this.persist(work);
      }
      if (!work.advising) {
        const waiting = work.run.attempts.find((a) => !a.stale && a.question && !a.question.suggestion);
        if (waiting) void this.advise(work, waiting, waiting.question!);
      }
    }
    const batch = schedule([...this.active.values()]);
    for (const { task } of batch) this.persist(task);
    for (const { task, attempt, agent } of batch) void this.execute(task, attempt, agent);
  }

  async advise(work: Execution, a: Attempt, q: Question) {
    work.advising = true;
    const supervisor = work.agents.find((agent) => agent.id === work.run.flow.orchestrator)!;
    try {
      const prompt = `Supervise without doing the job. For clarification, answer only from known facts or ask the user. For incidents propose retry, reassign to a listed agent, skip via a forward outcome, or ask if uncertain. Return JSON {"action":"answer|ask|retry|reassign|skip","reason":"answer or concrete recovery instructions","agent":"optional id","outcome":"optional route"}.\n${JSON.stringify({ request: work.task.request, attempt: a, agents: work.agents.map((agent) => agent.id) })}`;
      const raw = await this.turn(work.dir, "supervisor", { ...supervisor, tools: [] }, prompt, work.snapshot.skills);
      if (a.question !== q || a.stale) return;
      const p = proposal.parse(JSON.parse(raw));
      q.suggestion = p;
      const node = placement(work.run, a);
      const key = p.action === "reassign" ? p.agent : node.kind === "job" && node.agent;
      const agent = work.agents.find((item) => item.id === key);
      const allowed = q.kind === "clarification" ? p.action === "answer" : q.kind === "incident" && agent &&
        automatic(work.task.mode, a.recoveries ?? 0, p, agent, settings(this.root).unattendedTools);
      if (allowed) resolveQuestion(work.run, a, p, "automatic", work.agents);
    } catch {
      q.suggestion = { action: "ask", reason: "No applicable automatic resolution. User input required." };
    } finally {
      work.advising = false;
      this.persist(work);
      this.pump();
    }
  }

  suspend(work: Execution, a: Attempt, question: Question) {
    a.state = "question";
    a.question = question;
    refresh(work.run);
  }

  async execute(work: Execution, attempt: Attempt, agent: Agent) {
    const { dir, run, snapshot } = work;
    try {
      const node = placement(run, attempt);
      const job = snapshot.jobs.find((j) => node.kind === "job" && j.id === node.job)!;
      if (attempt.workspace) {
        const changed = workspaceStamp(this.root) !== attempt.workspace;
        delete attempt.workspace;
        if (changed) throw new Error("Workspace changed during clarification. Reconcile before continuing.");
      }
      const instruction = attempt.history?.at(-1)?.reason;
      const prompt = jobPrompt(dir, run, attempt, job.skill) + (instruction ? `\nResume: ${instruction}` : "");
      const response = await this.turn(dir, "worker", agent, prompt, snapshot.skills, attempt.id);
      if (/^\s*\{\s*"question"\s*:/.test(response)) {
        const { question } = z.object({ question: z.string().trim().min(1) }).strict().parse(JSON.parse(response));
        this.suspend(work, attempt, { kind: "clarification", text: question, workspace: workspaceStamp(this.root) });
        return;
      }
      let report;
      try { report = checkReport(run, attempt, response); }
      catch (error) {
        const corrected = await this.turn(dir, "worker", { ...agent, tools: [] },
          `Correct only your previous JSON report. Do not redo work. ${String(error)}`, snapshot.skills, attempt.id);
        report = checkReport(run, attempt, corrected);
      }
      finish(run, attempt.id, storeReport(dir, attempt, report));
    } catch (error) {
      this.suspend(work, attempt, { kind: "incident", text: String(error) });
    } finally {
      this.persist(work);
      this.pump();
    }
  }

  decide(taskId: string, attemptId: number, outcome: string, note: string) {
    const work = this.active.get(taskId);
    const a = work?.run.attempts[attemptId - 1];
    if (!work || !a || placement(work.run, a).kind !== "decision") throw new Error("Not a Decision");
    finish(work.run, attemptId, { outcome, summary: note, actor: "user" });
    this.persist(work);
    this.pump();
  }

  async command(value: unknown) {
    const cmd = z.object({ action: z.string(), task: z.string().optional() }).passthrough().parse(value);
    if (cmd.action === "create") return this.create(cmd.request);
    const task = z.uuid().parse(cmd.task);
    if (cmd.action === "select") return this.select(task, z.string().parse(cmd.answer));
    if (cmd.action === "resolve" || cmd.action === "extend") {
      const work = this.active.get(task);
      const attempt = work?.run.attempts[z.int().positive().parse(cmd.attempt) - 1];
      if (!work || !attempt) throw new Error("Missing attempt");
      if (cmd.action === "extend") extendReturn(work.run, attempt.id);
      else resolveQuestion(work.run, attempt, proposal.parse(cmd.proposal), "user", work.agents);
      this.persist(work);
      this.pump();
    } else if (cmd.action === "decide") this.decide(task, z.int().positive().parse(cmd.attempt), z.string().parse(cmd.outcome), z.string().parse(cmd.note ?? ""));
    else if (cmd.action !== "inspect") throw new Error("Unknown action");
    const dir = taskPath(this.root, task);
    return { task: JSON.parse(readFileSync(join(dir, "task.json"), "utf8")), run: this.active.get(task)?.run };
  }
}
