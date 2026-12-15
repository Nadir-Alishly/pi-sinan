import { useEffect, useState } from "react";
import { Pause, Play, Square } from "lucide-react";
import type { Run, Attempt } from "../src/engine.js";
import type { Activity } from "../src/inspect.js";
import { command, fileNames, modes, type Summary } from "./api";
import { Graph, type GraphLibrary } from "./graph";
import type { Usage } from "../src/usage.js";
import { totals } from "../src/totals.js";
import { money } from "./usage";

interface Details extends GraphLibrary { run: Run; usage: Usage[]; activity: Activity[]; documents: Record<string, string> }

function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function Question({ task, run, attempt }: { task: string; run: Run; attempt: Attempt }) {
  const node = run.flow.nodes.find((n) => n.id === attempt.node);
  const [note, set] = useState("");
  const q = attempt.question;
  const options = run.flow.edges.filter((e) => e.from === attempt.node && !e.return);
  const [route, choose] = useState(options[0]?.outcome);
  const [agent, assign] = useState("");
  const resolve = (action: string) => command("resolve", { task, attempt: attempt.id,
    proposal: { action, reason: note || q?.suggestion?.reason, agent: action === "reassign" ? agent : undefined, outcome: action === "skip" ? route : undefined } });
  return <section className="card stack questionBox">
    <strong>{node?.kind === "decision" ? node.prompt : q?.text}</strong>
    {attempt.inputs.map((input) => <span key={input}>{run.attempts[input - 1].result?.summary}</span>)}
    {q?.suggestion && <small>Orchestrator: {q.suggestion.action} — {q.suggestion.reason}</small>}
    <input aria-label="Response" placeholder={q ? "Your answer or recovery instructions" : "Optional note"} value={note} onChange={(e) => set(e.target.value)}/>
    <div className="row wrap">
      {node?.kind === "decision" && node.choices.map((outcome) => <button className="primary" key={outcome} onClick={() => command("decide", { task, attempt: attempt.id, outcome, note })}>{outcome}</button>)}
      {q?.kind === "clarification" && <button className="primary" disabled={!note.trim()} onClick={() => resolve("answer")}>Answer</button>}
      {q && q.kind !== "clarification" && <>
        <button className="primary" disabled={!note && !q.suggestion} onClick={() => resolve("retry")}>Authorize retry</button>
        <input aria-label="Replacement agent" placeholder="Agent ID" value={agent} onChange={(e) => assign(e.target.value)}/>
        <button disabled={!agent || !note} onClick={() => resolve("reassign")}>Reassign</button>
        <select aria-label="Forward outcome" value={route} onChange={(e) => choose(e.target.value)}>{[...new Set(options.map((e) => e.outcome))].map((v) => <option key={v}>{v}</option>)}</select>
        <button disabled={!route || !note} onClick={() => resolve("skip")}>Skip and route</button>
      </>}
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
    {run?.reason && <span role="status">{run.reason}</span>}
    {run && <>
      {!terminal && run.heldReturns?.map((h) => <button key={h.target} onClick={() => command("extend", { task: task.id, attempt: h.target })}>Allow one more Return to {run.attempts[h.target - 1].node}</button>)}
      {!terminal && run.attempts.filter((a) => !a.stale && a.state === "question").map((a) => <Question key={a.id} task={task.id} run={run} attempt={a}/>)}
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
