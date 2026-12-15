import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { agent as agentSchema, modelIssue, validate, workflow, type ResolvedAgent, type Resources } from "./definitions.js";
import { automatic, proposal, resolveQuestion, unattended, workspaceStamp, type Question } from "./recovery.js";
import { generate } from "./generate.js";
import { projectUsage, taskUsage } from "./usage.js";
import { activity, documents, inspectedRun } from "./inspect.js";
import { ended, reconcile, tasks } from "./lifecycle.js";
import { atomicWrite, changeDefinition, readLibrary, revision } from "./library.js";
import { begin, extendReturn, finish, loadRun, placement, refresh, saveRun, type Attempt } from "./engine.js";
import { checkReport, jobPrompt, storeReport } from "./reports.js";
import { schedule, type Work } from "./scheduler.js";
import { openSession, runTurn, type loadSdk, type SessionConfig } from "./session.js";
import { attachmentLimits, finishSelection, prepare, saveSettings, settings, settingsSchema, taskPath, type Snapshot, type Task } from "./tasks.js";

interface Execution extends Work {
  task: Task;
  dir: string;
  snapshot: Snapshot;
  advising?: boolean;
  supervising?: boolean;
}

type SDK = Awaited<ReturnType<typeof loadSdk>>;

export class Service {
  readonly active = new Map<string, Execution>();
  readonly sessions = new Map<string, AgentSession>();
  constructor(readonly root: string, readonly pi: SDK, readonly runtime: ModelRuntime, readonly notify: () => void, readonly providerWarning?: string) {}

  restore() {
    for (const task of tasks(this.root)) {
      if (task.status !== "ready" || this.active.has(task.id)) continue;
      const dir = taskPath(this.root, task.id);
      if (!existsSync(join(dir, "run.json"))) { this.launch(task); continue; }
      const snapshot: Snapshot = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8"));
      const run = loadRun(dir);
      reconcile(dir, run);
      const work = { task, dir, snapshot, agents: snapshot.agents, run, paused: run.paused || !run.supervised };
      this.active.set(task.id, work);
      this.persist(work);
      if (!ended(run) && !run.supervised && !run.paused) void this.supervise(work);
    }
    this.pump();
  }

  async resources(): Promise<Resources> {
    const prefs = this.pi.SettingsManager.create(this.root, this.pi.getAgentDir(), { projectTrusted: false });
    const models = (await this.runtime.getAvailable()).map((model) => {
      const { provider, id } = model;
      const level = prefs.getModelThinkingLevel(provider, id) ?? prefs.getDefaultThinkingLevel() ?? "medium";
      return { provider, providerName: this.runtime.getProvider(provider)?.name, id,
        levels: this.pi.getSupportedThinkingLevels(model), defaultEffort: this.pi.clampThinkingLevel(model, level) };
    });
    const { skills } = this.pi.loadSkills({ cwd: this.root, agentDir: this.pi.getAgentDir(), skillPaths: [], includeDefaults: true });
    return { models, tools: ["read", "ls", "grep", "find", "bash", "edit", "write"],
      skills: Object.fromEntries(skills.map((s) => [s.name, readFileSync(s.filePath, "utf8")])) };
  }

  async turn(dir: string, role: Exclude<SessionConfig["role"], "generator">, agent: ResolvedAgent, prompt: string, skills: Record<string, string>, attempt?: number) {
    const session = await openSession(this.pi, this.runtime, {
      ...agent, role, root: this.root, taskDir: dir, agent: agent.id,
      skills: agent.skills.map((s) => skills[s]),
    });
    if ([...this.active.values()].some((w) => w.dir === dir && w.run.status === "cancelled")) {
      session.dispose();
      throw new Error("Task cancelled");
    }
    const key = `${dir}:${role}:${agent.id}`;
    this.sessions.set(key, session);
    try {
      return await runTurn(session, prompt, (event) => {
        if (!["message_end", "tool_execution_start", "tool_execution_end", "agent_settled"].includes(event.type)) return;
        const priced = event.type === "message_end" && event.message.role === "assistant" &&
          Object.values(session.model?.cost ?? {}).some((v) => typeof v === "number" && v > 0);
        appendFileSync(join(dir, "activity.jsonl"), JSON.stringify({ time: Date.now(), role, agent: agent.id, attempt, priced, event }) + "\n", { mode: 0o600 });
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
    if (work.supervising) return;
    work.supervising = true;
    const { snapshot, dir } = work;
    const supervisor = snapshot.agents.find((a) => a.id === snapshot.workflow.orchestrator)!;
    try {
      await this.turn(dir, "supervisor", { ...supervisor, tools: [] },
        `Read this workflow before dispatch. Summarize its routing, joins, returns and human checkpoints. Do not perform any jobs.\n${JSON.stringify(snapshot.workflow, (key, value) => key === "bends" ? undefined : value)}`, snapshot.skills);
      if (ended(work.run)) return;
      work.run.supervised = true;
      work.paused = work.run.paused;
      refresh(work.run);
    } catch (error) {
      if (ended(work.run)) return;
      work.run.paused = true;
      work.run.reason = `Supervisor could not start: ${String(error)}`;
      work.run.status = "blocked";
    } finally { work.supervising = false; }
    this.persist(work);
    this.pump();
  }

  persist(work: Execution) {
    if (ended(work.run)) work.run.endedAt ??= Date.now();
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
      if (work.paused || ended(work.run) || work.run.status === "draining") continue;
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
      if (a.question !== q || a.stale || ended(work.run)) return;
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

  async execute(work: Execution, attempt: Attempt, agent: ResolvedAgent) {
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
      if (run.status === "cancelled") return;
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
      if (run.status !== "cancelled") this.suspend(work, attempt, { kind: "incident", text: error instanceof Error ? error.message : String(error) });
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

  async control(task: string, action: string) {
    const work = this.active.get(task);
    const dir = taskPath(this.root, task);
    if (action === "delete") {
      if (work && (!ended(work.run) || work.advising || work.supervising)) throw new Error("Stop the task before deletion");
      this.active.delete(task);
      rmSync(dir, { recursive: true });
      this.notify();
      return;
    }
    if (!work) {
      if (action !== "cancel") throw new Error("Task is not running");
      const file = join(dir, "task.json");
      atomicWrite(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), status: "cancelled" }));
      this.notify();
      return;
    }
    if (ended(work.run)) throw new Error("Task already ended");
    work.run.paused = action !== "resume";
    work.paused = work.run.paused || !work.run.supervised;
    if (action === "cancel") {
      work.run.status = "cancelled";
      work.run.reason = "Cancelled. Partial changes may remain.";
      this.persist(work);
      await Promise.all([...this.sessions].filter(([key]) => key.startsWith(`${dir}:`)).map(([, session]) => session.abort()));
      for (const a of work.run.attempts) if (a.state !== "done") a.state = "cancelled";
    } else if (action === "resume" && !work.run.supervised) void this.supervise(work);
    this.persist(work);
    this.pump();
  }

  async command(value: unknown) {
    const cmd = z.object({ action: z.string(), task: z.string().optional() }).passthrough().parse(value);
    if (cmd.action === "usage") return projectUsage(this.root);
    if (cmd.action === "create") return this.create(cmd.request);
    if (cmd.action === "list") return tasks(this.root).map((task) => {
      const run = this.active.get(task.id)?.run;
      return { ...task, status: run?.paused && !ended(run) ? (run.attempts.some((a) => a.state === "active") ? "pausing" : "paused") : run?.status ?? task.status };
    });
    if (cmd.action === "generate") {
      return generate(cmd, readLibrary(), await this.resources(), async (selected, skills, prompt) => {
        const session = await openSession(this.pi, this.runtime, {
          root: this.root, role: "generator", agent: "generator", provider: selected.provider, model: selected.id,
          effort: selected.defaultEffort, tools: [], skills,
        });
        try { return await runTurn(session, prompt, () => {}); }
        finally { session.dispose(); }
      });
    }
    if (cmd.action === "saveDefinition") {
      const kind = z.enum(["agents", "jobs", "types", "workflows"]).parse(cmd.kind);
      if (kind === "agents" && cmd.value !== null) {
        const issue = modelIssue(agentSchema.parse(cmd.value), await this.resources());
        if (issue) throw new Error(issue);
      }
      changeDefinition(kind, z.string().parse(cmd.id), cmd.value, z.string().optional().parse(cmd.previous));
      this.notify();
      return { ok: true };
    }
    if (cmd.action === "library" || cmd.action === "validate") {
      const lib = readLibrary();
      const resources = await this.resources();
      if (cmd.action === "validate") return validate(workflow.parse(cmd.value), lib, resources);
      const versions = Object.fromEntries(Object.entries(lib).map(([kind, values]) => [kind,
        Object.fromEntries(values.map((item: { id: string }) => [item.id, revision(item)]))]));
      const errors = Object.fromEntries(lib.workflows.map((w) => [w.id, validate(w, lib, resources)]));
      return { ...lib, providerWarning: this.providerWarning, manualRoutes: true, generation: true, versions, errors, resources: { ...resources, skills: Object.keys(resources.skills) } };
    }
    if (cmd.action === "settings") {
      const prefs = settingsSchema.parse(cmd.settings);
      saveSettings(this.root, { ...prefs, confirmedStarter: settings(this.root).confirmedStarter });
      this.notify();
      return { ok: true };
    }
    if (cmd.action === "choices") {
      const lib = readLibrary();
      return { root: this.root, workflows: lib.workflows, agents: lib.agents, prefs: settings(this.root), attachmentLimits };
    }
    const task = z.uuid().parse(cmd.task);
    if (["pause", "resume", "cancel", "delete"].includes(cmd.action)) {
      await this.control(task, cmd.action);
      return { ok: true };
    }
    if (this.active.has(task) && ended(this.active.get(task)!.run) && cmd.action !== "inspect") throw new Error("Task already ended");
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
    const { run, snapshot } = this.active.get(task) ?? {};
    const jobs = snapshot?.jobs.map(({ id, name, type, outcomes }) => ({ id, name, type, outcomes }));
    const agents = snapshot?.agents.map(({ id, name, provider, model, tools }) => ({ id, name, provider, model, tools }));
    const rows = activity(dir);
    return { task: JSON.parse(readFileSync(join(dir, "task.json"), "utf8")), run: run && inspectedRun(run, rows), jobs, agents, types: snapshot?.types,
      usage: taskUsage(dir), activity: rows, documents: run ? documents(dir, run) : {} };
  }
}
