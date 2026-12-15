import { useState, type ReactNode } from "react";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Connection, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { Edge, Job, JobType, Placement, Workflow } from "../src/definitions.js";
import { general } from "../src/job-types.js";
import type { Run } from "../src/engine.js";
import { command } from "./api";
import type { Catalog } from "./library";

function position(n: Placement, i: number) {
  return { x: n.x ?? (i % 3) * 300, y: n.y ?? Math.floor(i / 3) * 164 };
}

export interface GraphLibrary {
  jobs: Pick<Job, "id" | "name" | "type" | "outcomes">[];
  types?: JobType[];
}

function JobCard({ data, isConnectable }: NodeProps<Node<{ label: ReactNode; outputs: string[]; result?: string }>>) {
  return <>
    <Handle type="target" position={Position.Left} isConnectable={isConnectable}/>
    {data.label}
    {data.outputs.map((name, i) => <div className="output" key={name}>
      {data.result === name && "✓ "}{name}
      <Handle id={String(i)} type="source" position={Position.Right} isConnectable={isConnectable} aria-label={`Output: ${name}`}/>
    </div>)}
  </>;
}
const nodeTypes = { job: JobCard };

export function Graph({ flow, library, run, selected, select, update, connect }: {
  library: GraphLibrary;
  flow: Workflow; run?: Run; selected?: string; select: (id: string) => void;
  update?: (nodes: Placement[]) => void; connect?: (c: Connection) => void;
}) {
  const outputs = new Map<string, string[]>();
  const nodes: Node[] = flow.nodes.map((n, i) => {
    const a = run?.attempts.findLast((v) => v.node === n.id && !v.stale);
    const job = n.kind === "job" && library.jobs.find((j) => j.id === n.job);
    const type = job ? library.types?.find((t) => t.id === job.type) ?? general : undefined;
    if (job) outputs.set(n.id, job.outcomes);
    const title = job ? job.name : n.kind === "job" ? n.job ?? "Choose job" : n.kind === "decision" ? n.prompt || "Decision" : n.kind;
    const state = a?.skipped ? "skipped" : a?.state;
    return { id: n.id, position: position(n, i), selected: selected === n.id,
      sourcePosition: Position.Right, targetPosition: Position.Left,
      type: n.kind === "job" ? "job" : n.kind === "start" ? "input" : ["success", "failure"].includes(n.kind) ? "output" : "default",
      style: type && { borderColor: type.color, background: `color-mix(in srgb, ${type.color} 14%, var(--surface))` },
      data: { outputs: job ? job.outcomes : [], result: a?.result?.outcome, label: <div className="nodeText">
        {type && <small style={{ color: type.color }} title={type.description}>{type.name}</small>}
        <strong>{title}</strong>
        <small>{n.kind === "job" ? (n.agent || "Assign agent") : n.id}</small>
        {run && <span className="row"><i className={`dot ${state}`}/>{state ?? "waiting"}</span>}</div> } };
  });
  const edges = flow.edges.map((e) => {
    const stroke = e.return ? "var(--red)" : "var(--muted)";
    const port = outputs.get(e.from)?.indexOf(e.outcome) ?? -1;
    return { id: e.id, source: e.from, sourceHandle: port >= 0 ? String(port) : undefined, target: e.to, type: "smoothstep",
      label: port < 0 ? `${e.return ? "↩ " : ""}${e.outcome}` : e.return ? "↩" : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke }, style: { stroke, strokeDasharray: e.return ? "6 4" : undefined },
      labelStyle: { fill: stroke }, labelBgStyle: { fill: "var(--canvas)" } };
  });
  return <div className="graph"><ReactFlow nodeTypes={nodeTypes} nodes={nodes} edges={edges} fitView fitViewOptions={{ padding: 0.2 }} minZoom={0.15} maxZoom={1.6}
    nodesDraggable={!!update} nodesConnectable={!!connect} onConnect={connect} onNodeClick={(_, n) => select(n.id)}
    onNodesChange={(changes) => {
      if (!update || ![...changes].some((c) => c.type === "position" && c.position)) return;
      const next = [...flow.nodes];
      for (const c of changes) if (c.type === "position" && c.position) {
        const i = next.findIndex((n) => n.id === c.id);
        if (i >= 0) next[i] = { ...next[i], ...c.position };
      }
      update(next);
    }} deleteKeyCode={null}><Background gap={18} color="#354b6e"/><Controls showInteractive={false}/></ReactFlow></div>;
}

export function GraphEditor({ flow, data, set }: { flow: Workflow; data: Catalog; set: (w: Workflow) => void }) {
  const [key, select] = useState(flow.nodes[0]?.id);
  const [issues, show] = useState<string[]>();
  const node = flow.nodes.find((n) => n.id === key);
  const agents = data.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>);
  const outcomes = (n: Placement) => n.kind === "job" ? data.jobs.find((j) => j.id === n.job)?.outcomes ?? [] : n.kind === "decision" ? n.choices : n.kind === "start" ? ["start"] : [];
  function update(changes: Partial<Workflow>) { show(undefined); set({ ...flow, ...changes }); }
  function patch(value: Placement) { update({ nodes: flow.nodes.map((n) => n.id === value.id ? value : n) }); }
  function edge(value: Edge) { update({ edges: flow.edges.map((e) => e.id === value.id ? value : e) }); }
  function link(source: string, target: string, port?: string | null) {
    const from = flow.nodes.find((n) => n.id === source)!;
    const names = outcomes(from);
    const outcome = port != null ? names[Number(port)] : names.find((o) => !flow.edges.some((e) => e.from === source && e.outcome === o)) ?? names[0];
    if (!outcome || !target) return;
    update({ edges: [...flow.edges, { id: crypto.randomUUID(), from: source, to: target, outcome }] });
    select(source);
  }
  function add(kind: Placement["kind"]) {
    let index = 1;
    while (flow.nodes.some((n) => n.id === `${kind}-${index}`)) index++;
    const id = `${kind}-${index}`;
    const next: Placement = kind === "decision" ? { id, kind, prompt: "Approve?", choices: ["approve", "revise"] } : { id, kind };
    update({ nodes: [...flow.nodes, next] }); select(id);
  }
  const targets = flow.nodes.filter((n) => n.kind !== "start");
  const current = node && position(node, flow.nodes.indexOf(node));
  return <div className="stack">
    <div className="row wrap">
      <label className="row">Orchestrator<select value={flow.orchestrator ?? ""} onChange={(e) => update({ orchestrator: e.target.value || undefined })}><option value="">Assign…</option>{agents}</select></label>
      {(["start", "job", "decision", "success", "failure"] as const).map((k) => <button key={k} type="button" disabled={k === "start" && flow.nodes.some((n) => n.kind === "start")} onClick={() => add(k)}>+ {k}</button>)}
      <button type="button" className="push" onClick={async () => show(await command<string[]>("validate", { value: flow }))}>Validate</button>
    </div>
    {issues && <div role="status">{issues.length ? issues.map((m) => <p key={m} className="error">{m}</p>) : "Ready to run"}</div>}
    <Graph flow={flow} library={data} selected={key} select={select} update={(nodes) => update({ nodes })} connect={({ source, target, sourceHandle }) => link(source, target, sourceHandle)}/>
    <div className="row wrap"><label className="row">Placement<select value={key ?? ""} onChange={(e) => select(e.target.value)}>{flow.nodes.map((n) => <option key={n.id}>{n.id}</option>)}</select></label>
      {node && current && <>{(["x", "y"] as const).map((axis) => <label key={axis} className="row">{axis}<input className="coordinate" type="number" value={Math.round(current[axis])} onChange={(e) => patch({ ...node, [axis]: Number(e.target.value) })}/></label>)}
        <button className="push" type="button" onClick={() => {
          const nodes = flow.nodes.filter((n) => n !== node);
          update({ nodes, edges: flow.edges.filter((e) => e.from !== key && e.to !== key) }); select(nodes[0]?.id);
        }}>Remove placement</button></>}
    </div>
    {node?.kind === "job" && <div className="row wrap">
      <label className="row">Job<select value={node.job ?? ""} onChange={(e) => patch({ ...node, job: e.target.value || undefined })}><option value="">Choose…</option>{data.jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
      <label className="row">Assigned agent<select value={node.agent ?? ""} onChange={(e) => patch({ ...node, agent: e.target.value || undefined })}><option value="">Assign…</option>{agents}</select></label>
    </div>}
    {node?.kind === "decision" && <div className="row wrap"><label>Question<input value={node.prompt} onChange={(e) => patch({ ...node, prompt: e.target.value })}/></label>
      <label>Choices (comma separated)<input value={node.choices.join(",")} onChange={(e) => patch({ ...node, choices: e.target.value.split(",").map((v) => v.trim()) })}/></label>
      <label>Unattended route<select value={node.unattended ?? ""} onChange={(e) => patch({ ...node, unattended: e.target.value || undefined })}><option value="">Wait for user</option>{node.choices.map((v, i) => <option key={i}>{v}</option>)}</select></label></div>}
    {node && <div className="stack">
      {flow.edges.filter((e) => e.from === key).map((e) => <div className="row wrap" key={e.id}>
        <select aria-label="Outcome" value={e.outcome} onChange={(v) => edge({ ...e, outcome: v.target.value })}>{[...new Set([e.outcome, ...outcomes(node)])].map((o) => <option key={o}>{o}</option>)}</select>→
        <select aria-label="Target" value={e.to} onChange={(v) => edge({ ...e, to: v.target.value })}>{targets.map((target) => <option key={target.id}>{target.id}</option>)}</select>
        <label className="row"><input type="checkbox" checked={!!e.return} onChange={(v) => edge({ ...e, return: v.target.checked })}/>Return</label>
        <button type="button" onClick={() => update({ edges: flow.edges.filter((v) => v !== e) })}>Disconnect</button></div>)}
      {outcomes(node).length > 0 && <label className="row">Connect to<select value="" onChange={(e) => link(key, e.target.value)}><option value="">Select target…</option>{targets.map((target) => <option key={target.id}>{target.id}</option>)}</select></label>}
    </div>}
    <h3>Agents · {data.agents.length}</h3>
    <div className="grid">{data.agents.map((a) => <button type="button" className="card tile" key={a.id} disabled={node?.kind !== "job"} onClick={() => node?.kind === "job" && patch({ ...node, agent: a.id })}><strong>{a.name}</strong><span>{a.description}</span><small>{flow.nodes.filter((n) => n.kind === "job" && n.agent === a.id).length} jobs</small></button>)}</div>
  </div>;
}
