import { execFile } from "node:child_process";
import { getPackageDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { taskCommand } from "./commands.js";
import { connect } from "./client.js";
import { installStarter } from "./library.js";
import { findProject, initProject } from "./project.js";

export default function sinan(pi: ExtensionAPI) {
  pi.registerCommand("sinan", {
    description: "Manage Sinan workflows",
    async handler(args, ctx) {
      if (!args.trim() && !findProject(ctx.cwd) && !await ctx.ui.confirm("Initialize Sinan?", ctx.cwd)) return;
      if (args.trim() === "init" || (!args.trim() && !findProject(ctx.cwd))) {
        const root = initProject(ctx.cwd);
        installStarter(ctx.model ?? { provider: "unconfigured", id: "choose-model" });
        ctx.ui.notify(`Sinan initialized in ${root}/.sinan`, "info");
        if (args.trim()) return;
      }
      if (!args.trim()) {
        const runner = await connect(ctx.cwd, getPackageDir());
        const url = `${runner.origin}/#${runner.token}`;
        const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
        execFile(opener, [url], (error) => {
          if (error) ctx.ui.notify(`Open this private dashboard link locally: ${url}`, "warning");
        });
        return;
      }
      if (/^(new|status|answer|pause|resume|cancel)(\s|$)/.test(args.trim())) {
        const runner = await connect(ctx.cwd, getPackageDir());
        await taskCommand(args, ctx.ui, async (cmd) => {
          const response = await fetch(`${runner.origin}/command`, {
            method: "POST", redirect: "error", body: JSON.stringify(cmd),
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${runner.token}` },
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error);
          return data;
        });
        return;
      }
      ctx.ui.notify("/sinan init — initialize this directory\n/sinan new [request]\n/sinan status|answer|pause|resume|cancel [task-id]\n/sinan help — show this list", "info");
    },
  });
}
