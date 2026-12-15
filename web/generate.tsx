import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import type { Drafts } from "../src/generate.js";
import type { Resources } from "../src/definitions.js";
import { command } from "./api";

const examples = {
  workflows: "Plan a release, run checks in parallel, then ask me to approve it.",
  jobs: "Review a change for regressions. Return pass or revise with evidence.",
  agents: "A read-only reviewer who checks documentation and examples.",
};

export function Generate({ kind, models, close, review }: {
  kind: keyof typeof examples; models: Resources["models"]; close: () => void; review: (drafts: Drafts) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState("");
  const [index, choose] = useState("");
  const [pending, wait] = useState(false);
  const [error, warn] = useState("");
  const name = kind.slice(0, -1);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="card generate" aria-labelledby="generate-title" onClose={close}>
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault();
      if (pending || !prompt.trim() || !index) return;
      wait(true); warn("");
      const { provider, id } = models[Number(index)];
      try {
        const drafts = await command<Drafts>("generate", { kind, prompt, provider, model: id });
        if (dialog.current?.open) review(drafts);
      } catch (err) { warn(err instanceof Error ? err.message : String(err)); }
      finally { wait(false); }
    }}>
      <div className="row"><Sparkles/><h2 id="generate-title">Generate {name}</h2>
        <button type="button" aria-label="Close" className="push" onClick={() => dialog.current?.close()}><X/></button>
      </div>
      <label>Prompt<textarea autoFocus required maxLength={16000} rows={5} value={prompt} disabled={pending}
        placeholder={examples[kind]} onChange={(e) => setPrompt(e.target.value)}/></label>
      <label>Pi model<select required value={index} disabled={pending || !models.length} onChange={(e) => choose(e.target.value)}>
        <option value="" disabled>{models.length ? "Choose a model…" : "Configure a provider in Pi first"}</option>
        {models.map((m, i) => <option key={i} value={i}>{m.provider}/{m.id}</option>)}
      </select></label>
      <small>Generate sends your prompt and relevant library metadata to this model. Provider charges may apply. No workspace tools are enabled.</small>
      <small>{kind === "workflows" ? "Review and save any proposed agents and jobs before the workflow." : "You can edit the draft before saving it."}</small>
      {error && <div role="alert" className="error">{error}</div>}
      {pending && <small role="status">Generating… Closing discards the result but does not stop the model call.</small>}
      <div className="row"><button type="button" className="push" onClick={() => dialog.current?.close()}>{pending ? "Discard" : "Cancel"}</button>
        <button className="primary" disabled={pending || !index || !prompt.trim()}><Sparkles/>Generate</button>
      </div>
    </form>
  </dialog>;
}
