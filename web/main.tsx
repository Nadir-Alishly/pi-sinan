import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUp, Bot, CheckSquare, House, FileText, Link2, PanelLeft, Paperclip, Search, Settings2, Workflow, X } from "lucide-react";
import { command, events, fileNames, modes, type Choices, type Summary } from "./api";
import type { Task } from "../src/tasks.js";
import { ModePicker, Projects, WorkflowPicker } from "./picker";
import { UsageChart } from "./usage";
import { Live } from "./live";
import { LibraryPage } from "./library";
import "./style.css";

const pages = { Home: House, Tasks: CheckSquare, Workflows: Workflow, Jobs: FileText, Agents: Bot, Settings: Settings2 };
type Page = keyof typeof pages;

function Preferences({ data }: { data: Choices }) {
  const [prefs, set] = useState(data.prefs);
  const [saved, mark] = useState(false);
  return <form className="stack card" onChange={() => mark(false)} onSubmit={async (e) => {
    e.preventDefault(); await command("settings", { settings: prefs }); mark(true);
  }}>
    <h2>Project settings</h2>
    <fieldset className="row wrap"><legend>Task defaults</legend>
      <WorkflowPicker data={data} value={prefs.workflow ?? ""} onChange={(workflow) => { mark(false); set({ ...prefs, workflow: workflow || undefined }); }}/>
      <ModePicker value={prefs.mode} onChange={(mode) => { mark(false); set({ ...prefs, mode }); }}/>
    </fieldset>
    <label>Selector agent<select value={prefs.selector ?? ""} onChange={(e) => set({ ...prefs, selector: e.target.value || undefined })}><option value="">None</option>{data.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    <fieldset><legend>Tools allowed during unattended recovery</legend>
      {[...new Set(data.agents.flatMap((a) => a.tools))].map((tool) => <label className="row" key={tool}><input type="checkbox" checked={prefs.unattendedTools.includes(tool)} onChange={(e) => set({ ...prefs, unattendedTools: e.target.checked ? [...prefs.unattendedTools, tool] : prefs.unattendedTools.filter((v) => v !== tool) })}/>{tool}</label>)}
    </fieldset>
    <button className="primary">{saved ? "Saved" : "Save settings"}</button>
  </form>;
}

function Composer({ data, open }: { data: Choices; open: (task: string) => void }) {
  const [text, setText] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const [uploads, pick] = useState<File[]>([]);
  const [paths, editPaths] = useState("");
  const [show, toggle] = useState(false);
  const [error, warn] = useState("");
  const [workflow, choose] = useState(data.prefs.workflow ?? "");
  const [mode, setMode] = useState(data.prefs.mode);
  const [pending, setPending] = useState(false);
  const files = paths.split("\n").map((s) => s.trim()).filter(Boolean);
  const preview = show ? uploads : [...uploads, ...files];
  const limits = data.attachmentLimits;
  const overLimit = limits && (uploads.length > limits.count || uploads.reduce((n, f) => n + f.size, 0) > limits.bytes);
  return <><div className="intro"><h1>What should sinan do?</h1><code>in {data.root}</code></div>
    <form className="composer card" onSubmit={async (e) => {
      e.preventDefault(); if (pending || overLimit || !text.trim()) return;
      setPending(true); warn("");
      try {
        const task = await command<Task>("create", { request: { text, files, workflow: workflow || undefined, mode } }, uploads);
        open(task.id);
      } catch (err) { warn(err instanceof Error ? err.message : String(err)); }
      finally { setPending(false); }
    }}>
      <textarea aria-label="Describe the task" rows={3} placeholder="Describe the task. Choose a workflow and mode." required disabled={pending} value={text} onChange={(e) => setText(e.target.value)} />
      <input ref={picker} type="file" multiple hidden onChange={(e) => {
        const added = Array.from(e.target.files ?? []);
        pick((current) => [...current, ...added]); warn(""); e.target.value = "";
      }}/>
      {preview.length > 0 && <div className="row wrap attachments">{preview.map((file, i) => {
        const path = typeof file === "string";
        const name = path ? file : file.name;
        return <span className="row" key={i}>{path ? <Link2/> : <FileText/>}<span title={name}>{name}</span>
          <button type="button" aria-label={`Remove ${name}`} disabled={pending} onClick={() => {
            if (path) editPaths(files.filter((_, index) => index !== i - uploads.length).join("\n"));
            else pick(uploads.filter((_, index) => index !== i));
            warn("");
          }}><X/></button></span>;
      })}</div>}
      {show && <div className="filePaths"><label htmlFor="task-files">File paths</label>
        <textarea id="task-files" autoFocus rows={2} disabled={pending} value={paths}
          placeholder={limits ? "One per line: docs/brief.md, /absolute/path or ~/Downloads/file" : "Project-relative paths, one per line"}
          onChange={(e) => { editPaths(e.target.value); warn(""); }}/></div>}
      {!limits && <p role="status">After active tasks finish, restart the runner to attach files from your device or use external paths.</p>}
      {overLimit && <p role="alert" className="error">Choose up to {limits.count} files totaling {limits.bytes / 1024 ** 2} MiB. Remove files to continue.</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row wrap composerTools">
        <button type="button" disabled={pending || !limits} title="Choose files from your device to copy into this task" onClick={() => picker.current?.click()}><Paperclip/>Attach files</button>
        <button type="button" disabled={pending} aria-expanded={show} title="Reference files by their paths without copying them" onClick={() => toggle(!show)}><Link2/>File paths</button>
        <WorkflowPicker data={data} value={workflow} onChange={choose}/>
        <ModePicker value={mode} onChange={setMode}/>
        <button className="primary push" disabled={pending || overLimit || !text.trim()} aria-label="Start task"><ArrowUp/></button>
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
    {task.request.files.length > 0 && <small>Files: {fileNames(task)}</small>}
    {confirm && <><h3>Confirm starter models and tools</h3>{data.agents.map((a) => <div key={a.id}>{a.name} · {a.provider}/{a.model} · {a.tools.join(", ")}</div>)}</>}
    {task.status === "choose" && <WorkflowPicker data={data} value={value} onChange={set} manual/>}
    {(confirm || task.status === "choose") && <button disabled={!confirm && !value} className="primary" onClick={() => command("select", { task: task.id, answer: confirm ? task.confirmation : value })}>{confirm ? "Confirm and start" : "Select workflow"}</button>}
  </section>;
}

function App() {
  const [page, setPage] = useState<Page>("Home");
  const [patterns, setPatterns] = useState(() => localStorage.getItem("sinan.patterns") !== "off");
  const [pattern, setPattern] = useState(1);
  const showPattern = page === "Home" && patterns;
  useEffect(() => {
    if (!showPattern) return;
    const timer = window.setInterval(() => setPattern((n) => n % 7 + 1), 5 * 60_000);
    return () => clearInterval(timer);
  }, [showPattern]);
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
    matchMedia("(max-width: 759px)").addEventListener("change", (e) => collapse(e.matches), { signal: controller.signal });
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
    <main className={showPattern ? "patterned" : undefined}
      style={showPattern ? { backgroundImage: `var(--shade), url(/assets/pattern-${pattern}.webp)` } : undefined}>
      <header className="row">{collapsed && <button aria-label="Expand sidebar" onClick={() => collapse(false)}><PanelLeft/></button>}<Icon/>{page}
        {page === "Home" && <button className="push patterns" role="switch" aria-checked={patterns}
          title="Rotate the Home background every five minutes" onClick={() => {
            setPatterns(!patterns);
            localStorage.setItem("sinan.patterns", patterns ? "off" : "on");
          }}>Patterns<span/></button>}
      </header>
      {error && <div className="error row" role="alert">{error}<button className="push" onClick={() => warn("")}>Dismiss</button></div>}
      {!online && <p role="status">{data ? "Disconnected. Reconnecting…" : "Connecting to Sinan… Open /sinan in Pi if this persists."}</p>}
      {data && (page === "Jobs" || page === "Agents" || page === "Workflows") && <div className="library"><LibraryPage key={page} section={page}/></div>}
      {data && (page === "Home" || page === "Tasks" || page === "Settings") && <div className={page === "Tasks" && active ? "library" : "content"}>
        {page === "Home" && <><Composer data={data} open={open}/><section><h3>Recent</h3>{tasks.length ? <TaskRows tasks={tasks.slice(0, 3)} open={open}/> : <p>No tasks yet. Start one above.</p>}</section><UsageChart tasks={tasks}/></>}
        {page === "Tasks" && (active ? (["choose", "confirm", "selecting"].includes(active.status) ? <Selection key={selected} task={active} data={data}/> : <Live key={selected} task={active} back={() => go("Tasks")}/>) : <section><h2>Tasks</h2>{!tasks.length && <p>No tasks yet.</p>}<TaskRows tasks={tasks} open={open}/></section>)}
        {page === "Settings" && <Preferences data={data}/>}
      </div>}
    </main></div>;
}
createRoot(document.getElementById("root")!).render(<App/>);
