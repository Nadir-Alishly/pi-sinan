import { useId, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Folder, Hand, ListChecks, ShieldAlert, ShieldCheck, Sparkles, Workflow } from "lucide-react";
import type { Resources } from "../src/definitions.js";
import { command, modes, type Choices } from "./api";

type Model = Resources["models"][number];

export function modelLabel({ id, provider, providerName }: Model) {
  const name = providerName && providerName !== provider ? `${providerName} (${provider})` : provider;
  return `${id} · ${name}`;
}

export function ModelSelect({ models, selected, onChange, missing, disabled }: {
  models: Model[]; selected?: Model; onChange: (model: Model) => void; missing?: string; disabled?: boolean;
}) {
  return <label>Pi model<select required disabled={disabled || !models.length} value={selected ? models.indexOf(selected) : ""}
    onChange={(e) => onChange(models[Number(e.target.value)])}>
    <option value="" disabled>{missing ?? (models.length ? "Choose a model…" : "Configure a provider in Pi first")}</option>
    {models.map((m, i) => <option key={i} value={i}>{modelLabel(m)}</option>)}
  </select></label>;
}

interface Option {
  value: string;
  name: string;
  description: string;
  icon: ReactNode;
  caution?: boolean;
}

export function Picker({ label, title, value, options, onChange, onOpen, children }: {
  label: string; title: string; value: string; options: Option[];
  onChange: (value: string) => void; onOpen?: () => void; children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button ref={button} type="button" className="picker" popoverTarget={id} aria-label={label} aria-haspopup="listbox" aria-expanded={open}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); menu.current?.showPopover(); }
      }}>{children}<ChevronDown size={12}/></button>
    <div id={id} ref={menu} popover="auto" role="listbox" aria-label={label} className="choices"
      onBeforeToggle={(e) => {
        if (e.newState !== "open") return;
        onOpen?.();
        const rect = button.current!.getBoundingClientRect();
        const style = e.currentTarget.style;
        const above = rect.top > innerHeight - rect.bottom;
        style.left = `${Math.max(10, Math.min(rect.left, innerWidth - 366))}px`;
        style.top = above ? "auto" : `${rect.bottom + 6}px`;
        style.bottom = above ? `${innerHeight - rect.top + 6}px` : "auto";
        style.maxHeight = `${Math.min(420, (above ? rect.top : innerHeight - rect.bottom) - 16)}px`;
      }}
      onToggle={(e) => {
        const shown = e.newState === "open";
        setOpen(shown);
        if (shown) {
          const selected = e.currentTarget.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? e.currentTarget.querySelector("button");
          selected?.focus({ preventScroll: true });
          selected?.scrollIntoView({ block: "nearest" });
        }
      }}
      onKeyDown={(e) => {
        const items = [...e.currentTarget.querySelectorAll("button")];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Tab") { menu.current?.hidePopover(); return; }
        const next = ({ ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 } as Record<string, number>)[e.key];
        if (next === undefined) return;
        e.preventDefault(); items[(next + items.length) % items.length]?.focus();
      }}>
      <h3>{title}</h3>
      {options.map((option) => <button key={option.value} type="button" role="option" aria-selected={value === option.value}
        tabIndex={option.value === value ? 0 : -1} className={option.caution ? "caution" : ""} onClick={() => {
          menu.current?.hidePopover(); button.current?.focus(); onChange(option.value);
        }}>{option.icon}<span>{option.name}<small>{option.description}</small></span>{value === option.value && <Check className="push"/>}</button>)}
    </div>
  </>;
}

type Mode = keyof typeof modes;
const modeOptions = [
  { value: "ask", name: modes.ask, icon: <Hand/>, description: "Ask before recovering from unexpected events." },
  { value: "auto", name: modes.auto, icon: <ShieldCheck/>, description: "Try one routine fix, then ask if still blocked." },
  { value: "persistent", name: modes.persistent, icon: <ShieldAlert/>, caution: true, description: "Try up to three fixes and adjust routes within your permissions." },
] as const;

export function ModePicker({ value, onChange }: { value: Mode; onChange: (v: Mode) => void }) {
  const current = modeOptions.find((v) => v.value === value)!;
  return <Picker title="How should Sinan handle unexpected events?" label={`Mode: ${current.name}`} value={value}
    options={[...modeOptions]} onChange={(v) => onChange(v as Mode)}>
    {current.icon}<span>Mode: {current.name}</span>
  </Picker>;
}

export function WorkflowPicker({ data, value, onChange, manual = false }: {
  data: Choices; value: string; onChange: (v: string) => void; manual?: boolean;
}) {
  const options = [
    ...(!manual ? [
      { value: "", name: "Ask each time", description: "Choose a workflow when the task starts.", icon: <ListChecks/> },
      { value: "auto", name: "Auto", description: "Let the selector agent match the request to a workflow.", icon: <Sparkles/> },
    ] : []),
    ...data.workflows.map((w) => ({ value: w.id, name: w.name, icon: <Workflow/>,
      description: w.description || w.category || `${w.nodes.filter((n) => n.kind === "job").length} jobs` })),
  ];
  const current = options.find((o) => o.value === value);
  const name = current?.name ?? "Choose…";
  return <Picker title="Which workflow should run?" label={`Workflow: ${name}`} value={value} options={options} onChange={onChange}>
    {current?.icon ?? <Workflow/>}<span>Workflow: {name}</span>
  </Picker>;
}

const projectName = (root: string) => root.split(/[\\/]/).at(-1) || root;
export function Projects({ root }: { root: string }) {
  const [paths, setPaths] = useState([root]);
  return <Picker label="Switch project" title="Sinan projects" value={root} onOpen={() => void command<string[]>("projects").then(setPaths)}
    options={paths.map((path) => ({ value: path, name: projectName(path), description: path, icon: <Folder/> }))}
    onChange={async (path) => {
      if (path === root) return;
      const { url } = await command<{ url: string }>("switchProject", { root: path });
      location.assign(url);
    }}><strong>{projectName(root)}</strong></Picker>;
}
