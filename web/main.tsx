import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUp, Bot, CheckSquare, Folder, House, FileText, PanelLeft, Search, Settings2, Workflow } from "lucide-react";
import { command, events, modes, type Choices, type Summary } from "./api";
import type { Task } from "../src/tasks.js";
import { Projects } from "./picker";
import { UsageChart } from "./usage";
import { Live } from "./live";
import { LibraryPage } from "./library";
import "./style.css";

const pages = { Home: House, Tasks: CheckSquare, Workflows: Workflow, Jobs: FileText, Agents: Bot, Settings: Settings2 };
type Page = keyof typeof pages;

function workflowOptions(data: Choices) {
  return <><option value="auto">Auto</option>{data.workflows.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</>;
}
function modeOptions() {
  return Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>);
}

function Preferences({ data }: { data: Choices }) {
  const [prefs, set] = useState(data.prefs);
  const [saved, mark] = useState(false);
  return <form className="stack card" onChange={() => mark(false)} onSubmit={async (e) => {
    e.preventDefault(); await command("settings", { settings: prefs }); mark(true);
  }}>
    <h2>Project settings</h2>
    <label>Default workflow<select value={prefs.workflow ?? ""} onChange={(e) => set({ ...prefs, workflow: e.target.value || undefined })}><option value="">Ask each time</option>{workflowOptions(data)}</select></label>
    <label>Default recovery<select value={prefs.mode} onChange={(e) => set({ ...prefs, mode: e.target.value as typeof prefs.mode })}>{modeOptions()}</select></label>
    <label>Selector agent<select value={prefs.selector ?? ""} onChange={(e) => set({ ...prefs, selector: e.target.value || undefined })}><option value="">None</option>{data.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    <fieldset><legend>Tools allowed during unattended recovery</legend>
      {[...new Set(data.agents.flatMap((a) => a.tools))].map((tool) => <label className="row" key={tool}><input type="checkbox" checked={prefs.unattendedTools.includes(tool)} onChange={(e) => set({ ...prefs, unattendedTools: e.target.checked ? [...prefs.unattendedTools, tool] : prefs.unattendedTools.filter((v) => v !== tool) })}/>{tool}</label>)}
    </fieldset>
    <button className="primary">{saved ? "Saved" : "Save settings"}</button>
  </form>;
}

function Composer({ data, open }: { data: Choices; open: (task: string) => void }) {
  const [text, setText] = useState("");
  const [files, attach] = useState("");
  const [show, toggle] = useState(false);
  const [workflow, choose] = useState(data.prefs.workflow ?? "");
  const [mode, setMode] = useState(data.prefs.mode);
  const [pending, setPending] = useState(false);
  return <><div className="intro"><h1>What should sinan do?</h1><code>in {data.root}</code></div>
    <form className="composer card" onSubmit={async (e) => {
      e.preventDefault(); if (pending || !text.trim()) return;
      setPending(true);
      try {
        const task = await command<Task>("create", { request: { text, files: files.split("\n").map((s) => s.trim()).filter(Boolean), workflow: workflow || undefined, mode } });
        open(task.id);
      } finally { setPending(false); }
    }}>
      <textarea aria-label="Describe the task" rows={3} placeholder="Describe the task. Choose a workflow and recovery mode." required value={text} onChange={(e) => setText(e.target.value)} />
      {show && <textarea aria-label="Project files" placeholder="Project-relative file paths, one per line" value={files} onChange={(e) => attach(e.target.value)}/>}
      <div className="row wrap"><button type="button" aria-label="Attach files from the project" onClick={() => toggle(!show)}><Folder/>{files && files.split("\n").length}</button>
        <label className="row"><Workflow/>Workflow:<select value={workflow} onChange={(e) => choose(e.target.value)}><option value="">Choose…</option>{workflowOptions(data)}</select></label>
        <label className="row">Recovery:<select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>{modeOptions()}</select></label>
        <button className="primary push" disabled={pending || !text.trim()} aria-label="Start task"><ArrowUp/></button>
      </div>
    </form></>;
}

function TaskRows({ tasks, open, small }: { tasks: Summary[]; open: (id: string) => void; small?: boolean }) {
  return <>{tasks.map((t) => <button key={t.id} className="task" onClick={() => open(t.id)}><i className={`dot ${t.status}`}/><span>{t.request.text}</span>{!small && <small>{t.status}</small>}</button>)}</>;
}

function Selection({ task, data }: { task: Summary; data: Choices }) {
  const [value, set] = useState("");
  const confirm = task.status === "confirm";
  return <section className="stack card"><h2>{task.request.text}</h2><p>{task.selection.reason} · {modes[task.mode]} · {task.status}</p>
    {confirm && <><h3>Confirm starter models and tools</h3>{data.agents.map((a) => <div key={a.id}>{a.name} · {a.provider}/{a.model} · {a.tools.join(", ")}</div>)}</>}
    {task.status === "choose" && <label>Choose a workflow<select value={value} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{data.workflows.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
    {(confirm || task.status === "choose") && <button disabled={!confirm && !value} className="primary" onClick={() => command("select", { task: task.id, answer: confirm ? task.confirmation : value })}>{confirm ? "Confirm and start" : "Select workflow"}</button>}
  </section>;
}

function App() {
  const [page, setPage] = useState<Page>("Home");
  const [selected, select] = useState("");
  const [data, setData] = useState<Choices>();
  const [tasks, setTasks] = useState<Summary[]>([]);
  const [error, warn] = useState("");
  const [online, setOnline] = useState(false);
  const [collapsed, collapse] = useState(innerWidth < 760);
  const search = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0, version = 0;
    const refresh = async () => {
      const seq = ++version;
      const [choices, list] = await Promise.all([command<Choices>("choices"), command<Summary[]>("list")]);
      if (seq === version) { setData(choices); setTasks(list); setOnline(true); }
    };
    const listen = () => events(controller.signal, () => {
      clearTimeout(timer); timer = window.setTimeout(refresh, 50);
    }).catch(() => { if (!controller.signal.aborted) { setOnline(false); timer = window.setTimeout(listen, 3000); } });
    const failed = (e: PromiseRejectionEvent) => { e.preventDefault(); warn(String(e.reason)); };
    const shortcut = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === "k") { e.preventDefault(); collapse(false); requestAnimationFrame(() => search.current?.focus()); } };
    window.addEventListener("unhandledrejection", failed);
    window.addEventListener("keydown", shortcut);
    void listen();
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener("unhandledrejection", failed); window.removeEventListener("keydown", shortcut); };
  }, []);
  function go(next: Page, task = "") { setPage(next); select(task); setFilter(""); if (innerWidth < 760) collapse(true); }
  function open(task: string) { go("Tasks", task); }
  const active = tasks.find((t) => t.id === selected);
  const Icon = pages[page];
  const matches = (name: string) => name.toLowerCase().includes(filter.toLowerCase());
  return <div className="shell">
    {!collapsed && <aside><div className="row brand"><b>s</b>{data ? <Projects root={data.root}/> : <strong>Sinan</strong>}<button aria-label="Collapse sidebar" className="push" onClick={() => collapse(true)}><PanelLeft/></button></div>
      <label className="row search"><Search/><input ref={search} aria-label="Quick actions" placeholder="Quick actions" value={filter} onChange={(e) => setFilter(e.target.value)}/><kbd>⌘K</kbd></label>
      <nav>{Object.entries(pages).map(([name, Symbol]) => <div key={name} className={name === "Settings" ? "bottom" : ""}>
        {matches(name) && <button aria-current={name === page ? "page" : undefined} onClick={() => go(name as Page)}><Symbol/>{name}</button>}
        {name === "Tasks" && <div className="sub"><TaskRows tasks={tasks.filter((t) => matches(t.request.text)).slice(0, 3)} open={open} small/></div>}
      </div>)}</nav><div className="row connection"><i className={`dot ${online ? "success" : "blocked"}`}/>{online ? "Connected to pi" : "Disconnected"}</div></aside>}
    <main><header className="row">{collapsed && <button aria-label="Expand sidebar" onClick={() => collapse(false)}><PanelLeft/></button>}<Icon/>{page}</header>
      {error && <div className="error row" role="alert">{error}<button className="push" onClick={() => warn("")}>Dismiss</button></div>}
      {!online && <p role="status">{data ? "Disconnected. Reconnecting…" : "Connecting to Sinan… Open /sinan in Pi if this persists."}</p>}
      {data && (page === "Jobs" || page === "Agents" || page === "Workflows") && <div className="library"><LibraryPage key={page} section={page}/></div>}
      {data && <div className={page === "Tasks" && active ? "library" : "content"}>
        {page === "Home" && <><Composer data={data} open={open}/><section><h3>Recent</h3>{tasks.length ? <TaskRows tasks={tasks.slice(0, 3)} open={open}/> : <p>No tasks yet. Start one above.</p>}</section><UsageChart tasks={tasks}/></>}
        {page === "Tasks" && (active ? (["choose", "confirm", "selecting"].includes(active.status) ? <Selection key={selected} task={active} data={data}/> : <Live key={selected} task={active} back={() => go("Tasks")}/>) : <section><h2>Tasks</h2>{!tasks.length && <p>No tasks yet.</p>}<TaskRows tasks={tasks} open={open}/></section>)}
        {page === "Settings" && <Preferences data={data}/>}
      </div>}
    </main></div>;
}
createRoot(document.getElementById("root")!).render(<App/>);
