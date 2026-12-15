import { useEffect, useState } from "react";
import { Pause, Play, Square, TriangleAlert } from "lucide-react";
import type { Agent } from "../src/definitions.js";
import type { Run, Attempt } from "../src/engine.js";
import type { Activity } from "../src/inspect.js";
import { command, fileNames, modes, type Summary } from "./api";
import { Graph, type GraphLibrary } from "./graph";
import type { Usage } from "../src/usage.js";
import { totals } from "../src/totals.js";
import { money } from "./usage";

interface Details extends GraphLibrary {
  run: Run; usage: Usage[]; activity: Activity[]; documents: Record<string, string>;
  agents?: Pick<Agent, "id" | "name" | "provider" | "model" | "tools">[];
}

function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function Recovery({ task, details, attempt }: { task: string; details: Details; attempt: Attempt }) {
  const { run, jobs, agents = [] } = details;
  const q = attempt.question!;
  const [action, select] = useState("retry");
  const [agent, assign] = useState("");
  const [route, choose] = useState("");
  const [instructions, setInstructions] = useState("");
  const [skipReason, setSkipReason] = useState("");
  const [pending, wait] = useState(false);
  const node = run.flow.nodes.find((n) => n.id === attempt.node);
  if (node?.kind !== "job") return null;
  function name(id: string) {
    const n = run.flow.nodes.find((n) => n.id === id);
    if (n?.kind === "job") return jobs.find((j) => j.id === n.job)?.name ?? id;
    if (n?.kind === "decision") return n.prompt;
    if (n?.kind === "failure") return "End as failed";
    return n?.kind === "end" || n?.kind === "success" ? "End" : id;
  }
  const job = name(node.id);
  const current = agents.find((a) => a.id === node.agent);
  const alternatives = agents.filter((a) => a.id !== node.agent);
  const replacement = alternatives.find((a) => a.id === agent);
  const missing = current?.tools.filter((t) => !replacement?.tools.includes(t));
  const edges = run.flow.edges.filter((e) => e.from === node.id);
  const outcomes = [...new Set(edges.filter((e) => !e.return).map((e) => e.outcome))];
  const retries = attempt.history?.filter((h) => ["retry", "reassign"].includes(h.action)).length ?? 0;
  const skip = action === "skip", change = action === "reassign";
  const note = skip ? skipReason : instructions;
  const required = skip || q.kind === "interrupted";
  const who = change ? replacement?.name : current?.name ?? node.agent;
  const prompt = skip ? "Reason for skipping (required)" : required ? "What did you verify, and how should the agent continue? (required)" : "Instructions for the retry (optional)";
  const canSubmit = !pending && (!required || note.trim()) && (!skip || route) && (!change || replacement);
  const legacy = q.text === "Error: Pi did not finish with a settled response";
  return <section className="card stack questionBox recovery" aria-label={`Recovery for ${job}`}>
    <div className="row wrap"><TriangleAlert/><strong>{job} couldn’t finish</strong>
      <small>{current ? `${current.name} · ${current.provider}/${current.model}` : node.agent}{retries > 0 && ` · ${retries} ${retries === 1 ? "retry" : "retries"}`}</small>
    </div>
    <div role="status">{legacy ? "Pi stopped before confirming the result. Check for partial work before retrying." : q.text}</div>
    {q.suggestion && q.suggestion.action !== "ask" && <small>Supervisor suggestion: {q.suggestion.reason}</small>}
    {attempt.inputs.map((id) => {
      const previous = run.attempts[id - 1];
      return previous.result?.summary && <details key={id}><summary>Previous job: {name(previous.node)}</summary><span>{previous.result.summary}</span></details>;
    })}
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault(); if (!canSubmit) return;
      wait(true);
      try {
        await command("resolve", { task, attempt: attempt.id, proposal: { action, agent: change ? agent : undefined,
          outcome: skip ? route : undefined, reason: note.trim() || `Retry ${job} with ${who}. Check existing work before repeating any steps.` } });
      } finally { wait(false); }
    }}>
      <fieldset className="row wrap" disabled={pending}>
        <legend>What should Sinan do?</legend>
        {[["retry", "Retry with the same agent"], ["reassign", "Choose another agent"], ["skip", "Skip this job"]].map(([value, label]) =>
          <label className="row" key={value}><input type="radio" name="action" value={value} checked={action === value}
            disabled={(value === "reassign" && !alternatives.length) || (value === "skip" && !outcomes.length)}
            onChange={() => select(value)}/>{label}</label>)}
      </fieldset>
      {!alternatives.length && <small>{details.agents ? "This task has no other agents." : "Restart the runner after active work finishes to see replacement agents and saved error details."}</small>}
      {change && <>
        <label>Replacement agent<select required value={agent} onChange={(e) => assign(e.target.value)}>
          <option value="" disabled>Choose an agent from this task…</option>
          {alternatives.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.provider}/{a.model}</option>)}
        </select></label>
        <small>This changes the agent for this job in this task only. {replacement && `Available tools: ${replacement.tools.join(", ") || "none"}.`}</small>
        {replacement && !!missing?.length && <small className="caution">{replacement.name} doesn’t have access to {new Intl.ListFormat("en", { type: "disjunction" }).format(missing)}. Check that this agent can do the work.</small>}
      </>}
      {skip && <>
        <div className="caution">This job will be marked skipped, not completed. The selected outcome takes effect immediately and may end the task. Verify any required output first.</div>
        <label>Next step<select required value={route} onChange={(e) => choose(e.target.value)}>
          <option value="" disabled>Choose an outcome and destination…</option>
          {outcomes.map((outcome) => <option key={outcome} value={outcome}>{outcome} → {edges.filter((e) => e.outcome === outcome).map((e) => `${e.return ? "Return to " : ""}${name(e.to)}`).join(", ")}</option>)}
        </select></label>
      </>}
      <label>{prompt}<input value={note} required={required} onChange={(e) => skip ? setSkipReason(e.target.value) : setInstructions(e.target.value)}/></label>
      <div className="row wrap">
        <button className="primary" disabled={!canSubmit}>{skip ? "Skip job and use this outcome" : `${run.paused ? "Queue retry" : "Retry"}${who ? ` with ${who}` : ""}`}</button>
        {run.paused && <small>Task paused. {skip ? "If jobs remain, select Resume to run them." : "After queuing the retry, select Resume at the top to run it."}</small>}
      </div>
    </form>
  </section>;
}

function Question({ task, run, attempt }: { task: string; run: Run; attempt: Attempt }) {
  const node = run.flow.nodes.find((n) => n.id === attempt.node);
  const [note, set] = useState("");
  const q = attempt.question;
  const answer = () => command("resolve", { task, attempt: attempt.id, proposal: { action: "answer", reason: note.trim() } });
  return <section className="card stack questionBox">
    <strong>{node?.kind === "decision" ? node.prompt : q?.text}</strong>
    {attempt.inputs.map((input) => <span key={input}>{run.attempts[input - 1].result?.summary}</span>)}
    {q?.suggestion?.action === "answer" && <small>Suggested answer: {q.suggestion.reason}</small>}
    <input aria-label="Response" placeholder={q ? "Your answer" : "Optional note"} value={note} onChange={(e) => set(e.target.value)}/>
    <div className="row wrap">
      {node?.kind === "decision" && node.choices.map((outcome) => <button className="primary" key={outcome} onClick={() => command("decide", { task, attempt: attempt.id, outcome, note })}>{outcome}</button>)}
      {q?.kind === "clarification" && <button className="primary" disabled={!note.trim()} onClick={answer}>Answer</button>}
    </div>
  </section>;
}

function Transcript({ rows }: { rows: Activity[] }) {
  return <>{rows.map((r, i) => <details key={i}>
    <summary>{new Date(r.time).toLocaleTimeString()} · {r.agent} · {r.label} — {r.text.slice(0, 80)}</summary>
    <pre>{r.text}</pre>
  </details>)}</>;
}

function History({ a, details }: { a: Attempt; details: Details }) {
  return <article className="card stack">
    <strong>#{a.id} · {a.node} · {a.skipped ? "skipped" : a.state}{a.stale ? " · superseded" : ""}</strong>
    <small>Inputs: {a.inputs.map((i) => `#${i}`).join(", ") || "task request"}{a.feedback?.length ? ` · feedback: ${a.feedback.join(", ")}` : ""}</small>
    {a.result && <span>{a.result.outcome} {a.result.actor && `(${a.result.actor})`} · {a.result.summary}</span>}
    {a.history?.map((v, i) => <div key={i}>{v.actor} · {v.action}: {v.question} → {v.reason}</div>)}
    {a.result?.artifacts?.map((v) => <code key={v}>{v}</code>)}
    {Object.keys(a.result?.handoffs ?? {}).map((key) => <details key={key}><summary>Handoff · {key}</summary><pre>{details.documents[`${a.id}/${key}`]}</pre></details>)}
    <Transcript rows={details.activity.filter((r) => r.attempt === a.id)}/>
  </article>;
}

export function Live({ task, back }: { task: Summary; back: () => void }) {
  const [details, load] = useState<Details>();
  const [timeline, toggle] = useState(false);
  const [selected, select] = useState<string>();
  const [now, tick] = useState(Date.now());
  const terminal = ["success", "failure", "cancelled"].includes(task.status);
  useEffect(() => {
    let current = true;
    void command<Details>("inspect", { task: task.id }).then((data) => { if (current) load(data); });
    return () => { current = false; };
  }, [task]);
  useEffect(() => {
    if (terminal) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [terminal]);
  if (!details) return <p>Loading run…</p>;
  const { run, activity } = details;
  const usage = totals(details.usage);
  const jobs = run?.flow.nodes.filter((n) => n.kind === "job") ?? [];
  const done = jobs.filter((n) => run.attempts.some((a) => a.node === n.id && !a.stale && !a.skipped && a.state === "done"));
  const paused = ["paused", "pausing"].includes(task.status);
  const agents = [...new Set(jobs.map((j) => j.agent))];
  const control = (action: string) => command(action, { task: task.id });
  return <div className="stack live">
    <div className="row wrap"><h2>{task.request.text}</h2><i className={`dot ${task.status}`}/>{task.status}
      <code className="push">{done.length} of {jobs.length} jobs · {elapsed((run?.endedAt ?? now) - task.created)} · {usage.tokens} tokens · {money(usage.cost)}</code>
      {!terminal ? <><button onClick={() => control(paused ? "resume" : "pause")}>{paused ? <Play/> : <Pause/>}{paused ? "Resume" : "Pause"}</button>
        <button onClick={() => { if (confirm("Stop workers? Partial changes will remain.")) void control("cancel"); }}><Square/>Abort</button></> :
        <button onClick={async () => { if (confirm("Delete this task and all local history?")) { await control("delete"); back(); } }}>Delete history</button>}
    </div>
    <small>{task.selection.reason} · {modes[task.mode]} · {task.status}{task.request.files.length > 0 && ` · ${fileNames(task)}`}</small>
    {run?.reason && run.reason !== "Recovery needs a decision" && <span role="status">{run.reason}</span>}
    {run?.paused && run.attempts.some((a) => !a.stale && a.state === "queued" && ["retry", "reassign"].includes(a.history?.at(-1)?.action ?? "")) &&
      <span role="status">Retry queued. Select Resume at the top to continue.</span>}
    {run && <>
      {!terminal && run.heldReturns?.map((h) => <button key={h.target} onClick={() => command("extend", { task: task.id, attempt: h.target })}>Allow one more Return to {run.attempts[h.target - 1].node}</button>)}
      {!terminal && run.attempts.filter((a) => !a.stale && a.state === "question").map((a) => a.question && a.question.kind !== "clarification"
        ? <Recovery key={`${a.id}:${a.history?.length}`} task={task.id} details={details} attempt={a}/>
        : <Question key={a.id} task={task.id} run={run} attempt={a}/>)}
      <div className="row wrap"><button aria-pressed={!timeline} onClick={() => toggle(false)}>Graph</button><button aria-pressed={timeline} onClick={() => toggle(true)}>Timeline</button>
        <small className="push">Orchestrator · {run.flow.orchestrator}</small></div>
      {!timeline && <Graph flow={run.flow} library={details} run={run} selected={selected} select={select}/>}
      {timeline && <section className="stack"><Transcript rows={activity}/></section>}
      <div className="grid">{agents.map((agent) => {
        const assigned = jobs.filter((j) => j.agent === agent);
        const active = run.attempts.findLast((a) => !a.stale && assigned.some((j) => j.id === a.node));
        return <button key={agent} className="card tile" onClick={() => select(active?.node ?? assigned[0].id)}>
          <strong>{agent}</strong><span>{active?.node ?? "Idle"} · {active?.state ?? "waiting"}</span><small>{assigned.length} jobs</small></button>;
      })}</div>
      <div className="row"><strong>Attempt history</strong>{selected && <button onClick={() => select(undefined)}>Show all</button>}</div>
      {run.attempts.filter((a) => !selected || selected === a.node).reverse().map((a) => <History key={a.id} details={details} a={a}/>)}
    </>}
  </div>;
}
