import { useEffect, useState } from "react";
import { Bot, FileText, Plus, Sparkles, Tags, Workflow as Graph } from "lucide-react";
import { general, palette } from "../src/job-types.js";
import type { Agent, Job, JobType, Library, Resources, Workflow } from "../src/definitions.js";
import { command } from "./api";
import { GraphEditor } from "./graph";
import { Generate } from "./generate";
import { ModelSelect, modelLabel } from "./picker";

export interface Catalog extends Library {
  manualRoutes?: boolean;
  generation?: boolean;
  providerWarning?: string;
  versions: Record<keyof Library, Record<string, string>>;
  errors: Record<string, string[]>;
  resources: Omit<Resources, "skills"> & { skills: string[] };
}
async function catalog() {
  const data = await command<Catalog>("library");
  const legacyJobs = !data.types || !data.versions.types;
  if (legacyJobs) {
    data.types = [general];
    for (const job of data.jobs) job.type = general.id;
  }
  data.resources.models.sort((a, b) => a.id.localeCompare(b.id) || a.provider.localeCompare(b.provider));
  const legacyAgents = data.resources.models.some((m) => !m.levels);
  return { ...data, legacyJobs, legacyAgents };
}

const kinds = { Agents: "agents", Jobs: "jobs", Types: "types", Workflows: "workflows" } as const;
type Section = keyof typeof kinds;
type Item = Agent | Job | JobType | Workflow;

function remainingDrafts(drafts: Item[], saved: Item) {
  const original = drafts[0].id;
  const rest = drafts.slice(1);
  const flow = rest.at(-1);
  if (original !== saved.id && flow && "nodes" in flow) {
    const key = "tools" in saved ? "agent" : "job";
    rest[rest.length - 1] = { ...flow,
      orchestrator: key === "agent" && flow.orchestrator === original ? saved.id : flow.orchestrator,
      nodes: flow.nodes.map((n) => n.kind === "job" && n[key] === original ? { ...n, [key]: saved.id } : n),
    };
  }
  return rest;
}

function blank(section: Section): Item {
  const fields = { name: "", id: "", description: "" };
  if (section === "Agents") return { ...fields, provider: "", model: "", effort: "default", tools: [], skills: [] };
  if (section === "Types") return { ...fields, color: palette.Cobalt };
  if (section === "Jobs") return { ...fields, type: general.id, outcomes: ["done"], skill: "" };
  return { ...fields, category: "", nodes: [{ id: "start", kind: "start" }], edges: [] };
}

function agentModel(data: Catalog, item: Agent) {
  const selected = data.resources.models.find((m) => m.provider === item.provider && m.id === item.model);
  const unsupported = item.effort !== "default" && selected?.levels && !selected.levels.includes(item.effort);
  const missing = item.model && !selected ? `Unavailable: ${item.model} · ${item.provider}` : undefined;
  const piDefault = selected?.defaultEffort ? `Pi default (${selected.defaultEffort})` : "Pi default";
  return { selected, unsupported, missing, piDefault };
}

function AgentFields({ data, item, set }: { data: Catalog; item: Agent; set: (value: Agent) => void }) {
  const { selected, unsupported, missing, piDefault } = agentModel(data, item);
  return <>
    <ModelSelect models={data.resources.models} selected={selected} missing={missing}
      onChange={(m) => set({ ...item, provider: m.provider, model: m.id })}/>
    {missing && <small role="alert" className="error">Check {item.provider} in Pi and restart the runner, or choose another model. The saved model hasn’t changed.</small>}
    <label>Thinking level<select required disabled={!selected?.levels} value={unsupported ? "" : item.effort}
      onChange={(e) => set({ ...item, effort: e.target.value as Agent["effort"] })}>
      {unsupported && <option value="" disabled>Unsupported: {item.effort}</option>}
      <option value="default">{piDefault}</option>
      {(selected?.levels ?? (item.effort === "default" ? [] : [item.effort])).map((v) => <option key={v} value={v}>{v}</option>)}
    </select></label>
    {unsupported && <small role="alert" className="error">This model doesn’t support {item.effort}. Choose Pi default or a supported level.</small>}
    {(["tools", "skills"] as const).map((key) => <fieldset key={key}><legend>Allowed {key}</legend><div className="row wrap">
      {[...new Set([...item[key], ...data.resources[key]])].map((v) => <label className="row" key={v}><input type="checkbox" checked={item[key].includes(v)} onChange={(e) => set({ ...item, [key]: e.target.checked ? [...item[key], v] : item[key].filter((s) => s !== v) })}/>{v}</label>)}
      {!data.resources[key].length && <small>No {key} available.</small>}
    </div></fieldset>)}
  </>;
}

function JobFields({ types, item, set }: { types: JobType[]; item: Job; set: (value: Job) => void }) {
  const type = types.find((t) => t.id === item.type);
  return <>
    <label>Job type<select required value={type?.id ?? ""} onChange={(e) => set({ ...item, type: e.target.value })}>
      {!type && <option value="">Missing type: {item.type}</option>}
      {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>{type && <small style={{ color: type.color }}>{type.description}</small>}</label>
    <label>Import skill<input type="file" accept=".md,text/markdown" onChange={async (e) => {
      const file = e.target.files?.[0]; if (file) set({ ...item, skill: await file.text() });
    }}/></label>
    <label>Job skill (Markdown)<textarea required rows={9} value={item.skill} onChange={(e) => set({ ...item, skill: e.target.value })}/></label>
    <label>Outcomes (one per line)<textarea required value={item.outcomes.join("\n")} onChange={(e) => set({ ...item, outcomes: e.target.value.split("\n") })}/></label>
  </>;
}

export function LibraryPage({ section: page }: { section: Section }) {
  const [section, switchTo] = useState(page);
  const [data, load] = useState<Awaited<ReturnType<typeof catalog>>>();
  const [item, set] = useState<Item>();
  const [generating, generate] = useState(false);
  const [drafts, review] = useState<Item[]>([]);
  const kind = item && "tools" in item ? "agents" : item && "skill" in item ? "jobs" : kinds[section];
  const singular = kind === "types" ? "job type" : kind.slice(0, -1);
  const [previous, setPrevious] = useState<string>();
  const [filter, search] = useState("");
  const [category, choose] = useState("");
  const [saving, pending] = useState(false);
  useEffect(() => { void catalog().then(load); }, []);
  if (!data) return <p>Loading library…</p>;
  const readOnly = (kind === "agents" && data.legacyAgents) || (page === "Jobs" && data.legacyJobs) || (page === "Workflows" && !data.manualRoutes);
  const canGenerate = data.generation && !readOnly && (!data.legacyAgents || kind === "jobs");
  const model = item && "tools" in item && agentModel(data, item);
  const invalidModel = model && (!model.selected || model.unsupported);
  const Symbol = section === "Agents" ? Bot : section === "Jobs" ? FileText : section === "Types" ? Tags : Graph;
  function edit(value?: Item) {
    setPrevious(value ? data!.versions[kind][value.id] : undefined);
    set(value ?? blank(section));
  }
  const used = item && (kind === "types" ? data.jobs.filter((j) => j.type === item.id) : data.workflows.filter((w) => (kind === "agents" && w.orchestrator === item.id) ||
    w.nodes.some((n) => n.kind === "job" && (kind === "agents" ? n.agent : kind === "jobs" ? n.job : null) === item.id)));
  function cancel() { set(undefined); review([]); }
  async function save(value: Item | null) {
    if (!item || saving || readOnly || (value && invalidModel)) return;
    pending(true);
    try {
      await command("saveDefinition", { kind, id: item.id, value, previous });
      load(await catalog());
      if (value && drafts.length > 1) {
        const next = remainingDrafts(drafts, value);
        review(next); set(next[0]);
      } else cancel();
    } finally { pending(false); }
  }
  const fields = item && <>
    <label>Name<input required value={item.name} onChange={(e) => set({ ...item, name: e.target.value })}/></label>
    <label>ID<input required disabled={!!previous} pattern={String.raw`[A-Za-z0-9_\-]{1,80}`} value={item.id} onChange={(e) => set({ ...item, id: e.target.value })}/></label>
    <label>Description<input required={kind === "types"} value={item.description} onChange={(e) => set({ ...item, description: e.target.value })}/></label>
  </>;
  if (item) return <form key={drafts.length} className={`editor stack ${"nodes" in item ? "studio" : ""}`} onSubmit={(e) => { e.preventDefault(); void save(item); }}>
    <div className="row editorTitle">
      {drafts.length > 0 && <Sparkles aria-label="AI draft"/>}
      <h2>{"nodes" in item && item.name ? item.name : `${drafts.length ? "Review" : previous ? "Edit" : "New"} ${singular}`}</h2>
      <button type="button" className="push" disabled={saving} onClick={cancel}>Cancel</button>
      {previous && !readOnly && <button type="button" disabled={!!used?.length || (kind === "types" && item.id === general.id)} onClick={() => { if (confirm(`Delete ${item.name} globally?`)) void save(null); }}>Delete</button>}
      <button className="primary" disabled={saving || readOnly || invalidModel}>{drafts.length > 1 ? `Save ${singular} & continue` : "Save"}</button></div>
    {drafts.length > 1 && <div className="card reviewNote">
      <strong>For {drafts.at(-1)!.name}</strong>
      <p>Next: {drafts.slice(1).map((d) => d.name).join(" → ")}</p>
      <small>Review each draft before saving it globally. Cancel discards only unsaved drafts.</small>
    </div>}
    {readOnly && page === "Jobs" && <p role="status">This older runner can only show jobs with the General type. After active tasks finish, restart the runner to edit jobs.</p>}
    {"skill" in item ? <fieldset disabled={readOnly} className="stack jobFields">
      {fields}<JobFields types={data.types} item={item} set={set}/>
    </fieldset> : "nodes" in item ? <GraphEditor flow={item} data={data} set={set}>
      {fields}
      <label>Category<input value={item.category} onChange={(e) => set({ ...item, category: e.target.value })}/></label>
    </GraphEditor> : fields}
    {used?.length ? <small>Used by {used.map((w) => w.name).join(", ")}</small> : null}
    {"tools" in item && readOnly && <p role="status">This older runner cannot check thinking levels. Restart it after active tasks finish to edit agents.</p>}
    {"tools" in item && <AgentFields data={data} item={item} set={set}/>}
    {"color" in item && <fieldset className="row wrap palette"><legend>Color</legend>
      {Object.entries(palette).map(([name, color]) => <label className="row" key={name}>
        <input type="radio" name="color" style={{ background: color }} checked={color === item.color} onChange={() => set({ ...item, color })}/>{name}
      </label>)}
    </fieldset>}
  </form>;
  const rows = data[kind].filter((v) => `${v.name} ${v.id} ${v.description}`.toLowerCase().includes(filter.toLowerCase()) && (!category || ("category" in v && v.category === category)));
  return <>
    <div className="row wrap toolbar">
      {page === "Jobs" && !readOnly && (["Jobs", "Types"] as const).map((s) => <button key={s} aria-pressed={s === section} onClick={() => { search(""); switchTo(s); }}>{s === "Jobs" ? "All jobs" : "Job types"}</button>)}
      {section === "Workflows" && ["", ...new Set(data.workflows.map((w) => w.category).filter(Boolean))].map((v) => <button key={v} aria-pressed={v === category} onClick={() => choose(v)}>{v || "All"}</button>)}
      <input className="push" type="search" placeholder={`Search ${kind}`} aria-label={`Search ${kind}`} value={filter} onChange={(e) => search(e.target.value)}/>
      {kind !== "types" && <button className="generateButton" disabled={!canGenerate} onClick={() => generate(true)}><Sparkles/>Generate with AI</button>}
      <button className="primary" disabled={readOnly} onClick={() => edit()}><Plus/>New {singular}</button>
    </div>
    {generating && kind !== "types" && <Generate kind={kind} models={data.resources.models} close={() => generate(false)} review={(result) => {
      const queue: Item[] = [...result.agents, ...result.jobs];
      if (result.workflow) queue.push(result.workflow);
      generate(false); setPrevious(undefined); review(queue); set(queue[0]); search(""); choose("");
    }}/>}
    {!canGenerate && <p role="status">An older runner is active. Restart it after active tasks finish to enable {readOnly ? "editing and " : ""}AI generation.</p>}
    {data.providerWarning && <p role="status" className="error">{data.providerWarning}</p>}
    <h3>Global {kind} · {rows.length}</h3>
    <div className="grid">{rows.map((v) => {
      const type = "color" in v ? v : "type" in v ? data.types.find((t) => t.id === v.type) : undefined;
      const model = "tools" in v && agentModel(data, v);
      return <button key={v.id} className="card tile" style={type && { borderColor: type.color, backgroundColor: `${type.color}24` }} onClick={() => edit(v)}>
      <div className="row"><Symbol style={{ color: type?.color }}/><strong>{v.name}</strong></div>
      <small style={{ color: type?.color }}>{"category" in v ? v.category : "type" in v ? type?.name ?? `Missing: ${v.type}` : v.id}</small>
      <span>{v.description}</span>
      {model && "tools" in v ? <small>
        {model.selected ? modelLabel(model.selected) : model.missing}<br/>
        {v.effort === "default" ? model.piDefault : `${model.unsupported ? "Unsupported" : "Thinking"}: ${v.effort}`}
      </small> : <small>{"nodes" in v ? `${v.nodes.filter((n) => n.kind === "job").length} jobs · ${data.errors[v.id].length ? "Draft" : "Ready"}` : "outcomes" in v ? v.outcomes.join(" · ") : `${data.jobs.filter((j) => j.type === v.id).length} jobs`}</small>}
    </button>; })}{!readOnly && <button className="card empty" onClick={() => edit()}><Plus/>New {singular}</button>}</div>
  </>;
}
