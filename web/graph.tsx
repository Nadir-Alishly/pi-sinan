import { useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Bot, CheckCheck, Plus, Route, Trash2, Unlink } from "lucide-react";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, useNodesInitialized, useReactFlow,
  useViewportStore, type Connection, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { Edge, Job, JobType, Placement, Workflow } from "../src/definitions.js";
import { grid, newPosition, snap, type Point } from "../src/geometry.js";
import { general } from "../src/job-types.js";
import type { Run } from "../src/engine.js";
import { command } from "./api";
import { edgeTypes } from "./wire";
import type { Catalog } from "./library";

const snapGrid: [number, number] = [grid, grid];

function position(n: Placement, i: number) {
  return { x: n.x ?? (i % 3) * 285, y: n.y ?? Math.floor(i / 3) * 200 };
}

export interface GraphLibrary {
  jobs: Pick<Job, "id" | "name" | "type" | "outcomes">[];
  types?: JobType[];
}

function OutputCard({ data, isConnectable }: NodeProps<Node<{ label: ReactNode; outputs: string[]; result?: string }>>) {
  return <>
    <Handle type="target" position={Position.Left} isConnectable={isConnectable}/>
    {data.label}
    {data.outputs.map((name, i) => <div className="output" key={i}>
      {data.result === name && "✓ "}{name}
      <Handle id={String(i)} type="source" position={Position.Right} isConnectable={isConnectable} aria-label={`Output: ${name}`}/>
    </div>)}
  </>;
}
const nodeTypes = { job: OutputCard, decision: OutputCard };

function FitCanvas({ count }: { count: number }) {
  const { fitView } = useReactFlow();
  const ready = useNodesInitialized();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  useEffect(() => { if (ready) void fitView(); }, [ready, width, height, count, fitView]);
  return null;
}

export function Graph({ flow, library, run, selected, select, update, connect, wire, selectWire, editEdge }: {
  wire?: string; selectWire?: (id?: string) => void; editEdge?: (edge: Edge) => void;
  library: GraphLibrary;
  flow: Workflow; run?: Run; selected?: string; select: (id: string) => void;
  update?: (nodes: Placement[]) => void; connect?: (c: Connection) => void;
}) {
  // React Flow discards handle bounds when a controlled node loses its measurements.
  const [sizes, setSizes] = useState(new Map<string, Node["measured"]>());
  const boxes = useMemo(() => flow.nodes.flatMap((n, i) => {
    const size = sizes.get(n.id);
    return size?.width && size.height ? [{ ...position(n, i), width: size.width, height: size.height }] : [];
  }), [flow.nodes, sizes]);
  const outputs = new Map<string, string[]>();
  const nodes: Node[] = flow.nodes.map((n, i) => {
    const a = run?.attempts.findLast((v) => v.node === n.id && !v.stale);
    const job = n.kind === "job" && library.jobs?.find((j) => j.id === n.job);
    const type = job ? library.types?.find((t) => t.id === job.type) ?? general : undefined;
    const ports = job ? job.outcomes : n.kind === "decision" ? n.choices : [];
    outputs.set(n.id, ports);
    const title = job ? job.name : n.kind === "job" ? n.job ?? "Choose job" : n.kind === "decision" ? n.prompt || "Decision" :
      n.kind === "success" ? "End" : n.kind === "failure" ? "Failure (legacy)" : n.kind;
    const state = a?.skipped ? "skipped" : a?.state;
    return { id: n.id, measured: sizes.get(n.id), position: position(n, i), selected: selected === n.id,
      sourcePosition: Position.Right, targetPosition: Position.Left,
      type: n.kind === "decision" || (n.kind === "job" && library.jobs) ? n.kind : n.kind === "start" ? "input" : n.kind === "job" ? "default" : "output",
      style: type && { borderColor: type.color, background: `color-mix(in srgb, ${type.color} 14%, var(--surface))` },
      data: { outputs: ports, result: a?.result?.outcome, label: <div className="nodeText">
        {type && <small style={{ color: type.color }} title={type.description}>{type.name}</small>}
        <strong>{title}</strong>
        <small>{n.kind === "job" ? (n.agent || "Assign agent") : n.id}</small>
        {run && <span className="row"><i className={`dot ${state}`}/>{state ?? "waiting"}</span>}</div> } };
  });
  const edges = flow.edges.map((e) => {
    const active = e.id === wire;
    const stroke = active ? "var(--teal)" : e.return ? "var(--red)" : "var(--muted)";
    const save = active && editEdge ? (bends: Point[]) => editEdge({ ...e, bends: bends.length ? bends : undefined }) : undefined;
    const port = outputs.get(e.from)?.indexOf(e.outcome) ?? -1;
    return { id: e.id, source: e.from, sourceHandle: port >= 0 ? String(port) : undefined, target: e.to, type: "wire",
      selected: active, data: { boxes, bends: e.bends, save },
      label: port < 0 ? `${e.return ? "↩ " : ""}${e.outcome}` : e.return ? "↩" : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke }, style: { stroke, strokeWidth: active ? 2 : 1, strokeDasharray: e.return ? "6 4" : undefined },
      labelStyle: { fill: stroke }, labelBgStyle: { fill: "var(--canvas)" } };
  });
  return <div className="graph"><ReactFlow nodeTypes={nodeTypes} edgeTypes={edgeTypes} nodes={nodes} edges={edges} fitView minZoom={0.15} maxZoom={1.6}
    elevateEdgesOnSelect={false} onEdgeClick={(_, e) => selectWire?.(e.id)} onPaneClick={() => selectWire?.()}
    snapToGrid={!!update} snapGrid={snapGrid} nodesDraggable={!!update} nodesConnectable={!!connect} onConnect={connect} onNodeClick={(_, n) => select(n.id)}
    onNodesChange={(changes) => {
      const resized = [...changes].filter((c) => c.type === "dimensions");
      if (resized.length) setSizes((old) => {
        const next = new Map(old);
        for (const c of resized) if (c.dimensions) next.set(c.id, c.dimensions);
        return next;
      });
      if (!update || ![...changes].some((c) => c.type === "position" && c.position)) return;
      const next = [...flow.nodes];
      for (const c of changes) if (c.type === "position" && c.position) {
        const i = next.findIndex((n) => n.id === c.id);
        if (i >= 0) next[i] = { ...next[i], x: snap(c.position.x), y: snap(c.position.y) };
      }
      update(next);
    }} deleteKeyCode={null}><FitCanvas count={nodes.length}/><Background gap={grid} color="#354b6e"/><Controls showInteractive={false} orientation="horizontal" position="bottom-center"/></ReactFlow></div>;
}

export function GraphEditor({ flow, data, set, children }: {
  flow: Workflow; data: Catalog; set: (w: Workflow) => void; children: ReactNode;
}) {
  const [key, setKey] = useState(flow.nodes[0]?.id);
  const [tab, setTab] = useState("Workflow");
  const [validation, show] = useState<{ flow: Workflow; issues: string[] }>();
  const issues = validation?.flow === flow ? validation.issues : undefined;
  const [wire, setWire] = useState<string>();
  function select(id: string) { setKey(id); setTab("Job"); setWire(undefined); }
  function selectWire(id?: string) {
    const connection = flow.edges.find((e) => e.id === id);
    if (connection) select(connection.from);
    setWire(id);
  }
  const node = flow.nodes.find((n) => n.id === key);
  const agents = data.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>);
  const outcomes = (n: Placement) => n.kind === "job" ? data.jobs.find((j) => j.id === n.job)?.outcomes ?? [] : n.kind === "decision" ? n.choices : n.kind === "start" ? ["start"] : [];
  function update(changes: Partial<Workflow>) { set({ ...flow, ...changes }); }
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
    update({ nodes: [...flow.nodes, { ...next, ...newPosition(flow.nodes.length) }] }); select(id);
  }
  const targets = flow.nodes.filter((n) => n.kind !== "start");
  const current = node && position(node, flow.nodes.indexOf(node));
  return <div className="workbench">
    <div className="row tools">
      {(["start", "job", "decision", "end"] as const).map((k) => k === "start" && flow.nodes.some((n) => n.kind === "start") ? null :
        <button key={k} type="button" aria-label={`Add ${k}`} onClick={() => add(k)}><Plus/>{k}</button>)}
      <button type="button" className="push" onClick={async () => show({ flow, issues: await command<string[]>("validate", { value: flow }) })}><CheckCheck/>Validate</button>
    </div>
    <Graph flow={flow} library={data} selected={key} select={select} update={(nodes) => update({ nodes })}
      wire={wire} selectWire={data.manualRoutes ? selectWire : undefined} editEdge={edge}
      connect={({ source, target, sourceHandle }) => link(source, target, sourceHandle)}/>
    <section className="inspector">
      <div role="tablist" aria-label="Settings" className="row">
        {["Workflow", "Job"].map((name) => <button key={name} type="button" role="tab" id={`${name}-tab`} aria-controls={`${name}-settings`}
          aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} onClick={() => setTab(name)} onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const next = tab === "Job" ? "Workflow" : "Job";
            setTab(next); document.getElementById(`${next}-tab`)?.focus();
          }}>{name}</button>)}
      </div>
      {!data.manualRoutes && <div role="status"><p className="error">This older runner cannot save line adjustments. Restart it after active tasks finish to edit workflows.</p></div>}
      {issues && <div role="status">{issues.length ? issues.map((m) => <p key={m} className="error">{m}</p>) : "Ready to run"}</div>}
      <div role="tabpanel" id="Workflow-settings" aria-labelledby="Workflow-tab" hidden={tab !== "Workflow"}
        onInvalidCapture={() => flushSync(() => setTab("Workflow"))}>
        {children}
        <label>Orchestrator<select value={flow.orchestrator ?? ""} onChange={(e) => update({ orchestrator: e.target.value || undefined })}><option value="">Assign…</option>{agents}</select></label>
      </div>
      <div role="tabpanel" id="Job-settings" aria-labelledby="Job-tab" hidden={tab !== "Job"}>
        <label>Placement<select value={key ?? ""} onChange={(e) => select(e.target.value)}>{flow.nodes.map((n) => <option key={n.id}>{n.id}</option>)}</select></label>
        {node && current && <div className="row coordinates">
          {(["x", "y"] as const).map((axis) => <label key={`${key}:${axis}:${current[axis]}`} className="row">{axis}
            <input type="number" step="any" defaultValue={current[axis]} onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
            }} onBlur={({ currentTarget: input }) => {
              const value = input.valueAsNumber;
              if (Number.isFinite(value) && value !== current[axis]) {
                input.value = String(snap(value));
                patch({ ...node, [axis]: snap(value) });
              } else input.value = String(current[axis]);
            }}/>
          </label>)}
          <button type="button" aria-label="Remove placement" title="Remove placement" onClick={() => {
            const nodes = flow.nodes.map((n, i) => ({ ...n, ...position(n, i) })).filter((n) => n.id !== key);
            update({ nodes, edges: flow.edges.filter((e) => e.from !== key && e.to !== key) }); setKey(nodes[0]?.id);
          }}><Trash2/></button>
        </div>}
        {node?.kind === "job" && <>
          <label className="row">Job<select value={node.job ?? ""} onChange={(e) => patch({ ...node, job: e.target.value || undefined })}>
            <option value="">Choose…</option>{data.jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
          </select></label>
          <label className="row">Assigned agent<select value={node.agent ?? ""} onChange={(e) => patch({ ...node, agent: e.target.value || undefined })}>
            <option value="">Assign…</option>{agents}
          </select></label>
        </>}
        {node?.kind === "decision" && <>
          <label>Question<input value={node.prompt} onChange={(e) => patch({ ...node, prompt: e.target.value })}/></label>
          <label>Choices (comma separated)<input value={node.choices.join(",")} onChange={(e) => patch({ ...node, choices: e.target.value.split(",").map((v) => v.trim()) })}/></label>
          <label>Unattended route<select value={node.unattended ?? ""} onChange={(e) => patch({ ...node, unattended: e.target.value || undefined })}>
            <option value="">Wait for user</option>{node.choices.map((v, i) => <option key={i}>{v}</option>)}
          </select></label>
        </>}
        {node && <div className="stack routes">
          {outcomes(node).length > 0 && <strong>Connections</strong>}
          {data.manualRoutes && flow.edges.some((e) => e.from === key) && <small>Select a line. Double-click a segment to add a bend, or select a bend and press Delete to remove it.</small>}
          {flow.edges.filter((e) => e.from === key).map((e) => <div className="route" key={e.id}>
            <select aria-label="Outcome" value={e.outcome} onChange={(v) => edge({ ...e, outcome: v.target.value })}>
              {[...new Set([e.outcome, ...outcomes(node)])].map((o) => <option key={o}>{o}</option>)}
            </select>→
            <select aria-label="Target" value={e.to} onChange={(v) => edge({ ...e, to: v.target.value })}>
              {targets.map((target) => <option key={target.id}>{target.id}</option>)}
            </select>
            <label className="row"><input type="checkbox" checked={!!e.return} onChange={(v) => edge({ ...e, return: v.target.checked })}/>Return</label>
            <button type="button" onClick={() => update({ edges: flow.edges.filter((v) => v !== e) })}><Unlink/>Disconnect</button>
            {data.manualRoutes && <div className="row lineTools">
              <button type="button" aria-pressed={wire === e.id} onClick={() => selectWire(wire === e.id ? undefined : e.id)}><Route/>Adjust line</button>
              {e.bends?.length ? <button type="button" onClick={() => edge({ ...e, bends: undefined })}>Reset to automatic</button> : null}
            </div>}
          </div>)}
          {outcomes(node).length > 0 && <label className="row">Connect to<select value="" onChange={(e) => link(key, e.target.value)}>
            <option value="">Select target…</option>{targets.map((target) => <option key={target.id}>{target.id}</option>)}
          </select></label>}
        </div>}
      </div>
    </section>
    <section className="agentDock" aria-label="Agent library">
      <h3>Agent library · {data.agents.length}</h3>
      <div className="row">{data.agents.map((a) => <button type="button" className="card" key={a.id} title={`${a.name} · ${a.model} · ${a.provider}${a.description ? ` — ${a.description}` : ""}`}
        disabled={node?.kind !== "job"} aria-pressed={node?.kind === "job" && node.agent === a.id}
        onClick={() => { if (node?.kind === "job") { patch({ ...node, agent: a.id }); setTab("Job"); } }}>
        <Bot/><span><strong>{a.name}</strong><small>{a.model} · {flow.nodes.filter((n) => n.kind === "job" && n.agent === a.id).length} jobs</small></span>
      </button>)}</div>
    </section>
  </div>;
}
