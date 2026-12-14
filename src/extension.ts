import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { connect } from "./client.js";
import { installStarter } from "./library.js";
import { initProject } from "./project.js";

export default function sinan(pi: ExtensionAPI) {
  pi.registerCommand("sinan", {
    description: "Manage Sinan workflows",
    async handler(args, ctx) {
      if (args.trim() === "init") {
        const root = initProject(ctx.cwd);
        installStarter(ctx.model ?? { provider: "unconfigured", id: "choose-model" });
        ctx.ui.notify(`Sinan initialized in ${root}/.sinan`, "info");
        return;
      }
      if (args.trim() === "status") {
        const runner = await connect(ctx.cwd);
        ctx.ui.notify(`Sinan runner ${runner.pid} active in ${runner.root}`, "info");
        return;
      }
      ctx.ui.notify("/sinan init — initialize this directory\n/sinan status — connect to the runner\n/sinan help — show this list", "info");
    },
  });
}
