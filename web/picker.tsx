import { useId, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Folder } from "lucide-react";
import { command } from "./api";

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
        if (shown) e.currentTarget.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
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
