import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { initProject } from "./project.js";

export default function sinan(pi: ExtensionAPI) {
  pi.registerCommand("sinan", {
    description: "Manage Sinan workflows",
    async handler(args, ctx) {
      if (args.trim() === "init") {
        const root = initProject(ctx.cwd);
        ctx.ui.notify(`Sinan initialized in ${root}/.sinan`, "info");
        return;
      }
      ctx.ui.notify("/sinan init — initialize this directory\n/sinan help — show this list", "info");
    },
  });
}
