import { useEffect, useState } from "react";
import { Bot, FileText, Plus, Workflow as Graph } from "lucide-react";
import type { Agent, Job, Library, Resources, Workflow } from "../src/definitions.js";
import { command } from "./api";
import { GraphEditor } from "./graph";

export interface Catalog extends Library {
  versions: Record<keyof Library, Record<string, string>>;
  errors: Record<string, string[]>;
  resources: Omit<Resources, "skills"> & { skills: string[] };
}
const kinds = { Agents: "agents", Jobs: "jobs", Workflows: "workflows" } as const;
type Section = keyof typeof kinds;
type Item = Agent | Job | Workflow;

function blank(section: Section): Item {
  const fields = { name: "", id: "", description: "" };
  if (section === "Agents") return { ...fields, provider: "", model: "", effort: "off", tools: [], skills: [] };
  if (section === "Jobs") return { ...fields, outcomes: ["done"], skill: "" };
  return { ...fields, category: "", nodes: [{ id: "start", kind: "start" }], edges: [] };
}

function AgentFields({ data, item, set }: { data: Catalog; item: Agent; set: (value: Agent) => void }) {
  const models = data.resources.models;
  return <>
    <label>Model<select required value={models.findIndex((v) => v.provider === item.provider && v.id === item.model)} onChange={(e) => {
      const model = models[Number(e.target.value)]; set({ ...item, provider: model.provider, model: model.id });
    }}><option value={-1} disabled>{item.model || "Select a Pi model"}</option>{models.map((m, index) => <option value={index} key={`${m.provider}/${m.id}`}>{m.provider}/{m.id}</option>)}</select></label>
    {!models.length && <p>Configure a provider in Pi to choose a model.</p>}
    <label>Effort<select value={item.effort} onChange={(e) => set({ ...item, effort: e.target.value as Agent["effort"] })}>{["off", "minimal", "low", "medium", "high", "xhigh", "max"].map((v) => <option key={v}>{v}</option>)}</select></label>
    {(["tools", "skills"] as const).map((key) => <fieldset key={key}><legend>Allowed {key}</legend><div className="row wrap">
      {[...new Set([...item[key], ...data.resources[key]])].map((v) => <label className="row" key={v}><input type="checkbox" checked={item[key].includes(v)} onChange={(e) => set({ ...item, [key]: e.target.checked ? [...item[key], v] : item[key].filter((s) => s !== v) })}/>{v}</label>)}
      {!data.resources[key].length && <small>No {key} available.</small>}
    </div></fieldset>)}
  </>;
}

function JobFields({ item, set }: { item: Job; set: (value: Job) => void }) {
  return <>
    <label>Import skill<input type="file" accept=".md,text/markdown" onChange={async (e) => {
      const file = e.target.files?.[0]; if (file) set({ ...item, skill: await file.text() });
    }}/></label>
    <label>Job skill (Markdown)<textarea required rows={9} value={item.skill} onChange={(e) => set({ ...item, skill: e.target.value })}/></label>
    <label>Outcomes (one per line)<textarea required value={item.outcomes.join("\n")} onChange={(e) => set({ ...item, outcomes: e.target.value.split("\n") })}/></label>
  </>;
}

export function LibraryPage({ section }: { section: Section }) {
  const kind = kinds[section];
  const singular = kind.slice(0, -1);
  const [data, load] = useState<Catalog>();
  const [item, set] = useState<Item>();
  const [previous, setPrevious] = useState<string>();
  const [filter, search] = useState("");
  const [category, choose] = useState("");
  const [saving, pending] = useState(false);
  useEffect(() => { void command<Catalog>("library").then(load); }, []);
  if (!data) return <p>Loading library…</p>;
  const Symbol = section === "Agents" ? Bot : section === "Jobs" ? FileText : Graph;
  function edit(value?: Item) {
    setPrevious(value ? data!.versions[kind][value.id] : undefined);
    set(value ?? blank(section));
  }
  const used = item && data.workflows.filter((w) => (kind === "agents" && w.orchestrator === item.id) ||
    w.nodes.some((n) => n.kind === "job" && (kind === "agents" ? n.agent : kind === "jobs" ? n.job : null) === item.id));
  async function save(value: Item | null) {
    if (!item || saving) return;
    pending(true);
    try {
      await command("saveDefinition", { kind, id: item.id, value, previous });
      load(await command<Catalog>("library")); set(undefined);
    } finally { pending(false); }
  }
  if (item) return <form className={`editor stack ${"nodes" in item ? "studio" : ""}`} onSubmit={(e) => { e.preventDefault(); void save(item); }}>
    <div className="row wrap"><h2>{previous ? `Edit ${singular}` : `New ${singular}`}</h2>
      <button type="button" className="push" onClick={() => set(undefined)}>Cancel</button>
      {previous && <button type="button" disabled={!!used?.length} onClick={() => { if (confirm(`Delete ${item.name} globally?`)) void save(null); }}>Delete</button>}
      <button className="primary" disabled={saving}>Save</button></div>
    <label>Name<input required value={item.name} onChange={(e) => set({ ...item, name: e.target.value })}/></label>
    <label>ID<input required disabled={!!previous} pattern={String.raw`[A-Za-z0-9_\-]{1,80}`} value={item.id} onChange={(e) => set({ ...item, id: e.target.value })}/></label>
    <label>Description<input value={item.description} onChange={(e) => set({ ...item, description: e.target.value })}/></label>
    {used?.length ? <small>Used by {used.map((w) => w.name).join(", ")}</small> : null}
    {"tools" in item && <AgentFields data={data} item={item} set={set}/>}
    {"skill" in item && <JobFields item={item} set={set}/>}
    {"nodes" in item && <><label>Category<input value={item.category} onChange={(e) => set({ ...item, category: e.target.value })}/></label><GraphEditor flow={item} data={data} set={set}/></>}
  </form>;
  const rows = data[kind].filter((v) => `${v.name} ${v.id} ${v.description}`.toLowerCase().includes(filter.toLowerCase()) && (!category || ("category" in v && v.category === category)));
  return <>
    <div className="row wrap toolbar">
      {section === "Workflows" && ["", ...new Set(data.workflows.map((w) => w.category).filter(Boolean))].map((v) => <button key={v} aria-pressed={v === category} onClick={() => choose(v)}>{v || "All"}</button>)}
      <input className="push" type="search" placeholder={`Search ${kind}`} aria-label={`Search ${kind}`} value={filter} onChange={(e) => search(e.target.value)}/>
      <button className="primary" onClick={() => edit()}><Plus/>New {singular}</button>
    </div>
    <h3>Global {kind} · {rows.length}</h3>
    <div className="grid">{rows.map((v) => <button key={v.id} className="card tile" onClick={() => edit(v)}>
      <div className="row"><Symbol/><strong>{v.name}</strong></div><small>{"category" in v ? v.category : v.id}</small>
      <span>{v.description}</span>
      <small>{"nodes" in v ? `${v.nodes.filter((n) => n.kind === "job").length} jobs · ${data.errors[v.id].length ? "Draft" : "Ready"}` : "tools" in v ? `${v.model} · ${v.effort}` : v.outcomes.join(" · ")}</small>
    </button>)}<button className="card empty" onClick={() => edit()}><Plus/>New {singular}</button></div>
  </>;
}
