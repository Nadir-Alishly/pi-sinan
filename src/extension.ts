import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function sinan(pi: ExtensionAPI) {
  pi.registerCommand("sinan", {
    description: "Manage Sinan workflows",
    async handler(_args, ctx) {
      ctx.ui.notify("Sinan commands: /sinan help — show this list", "info");
    },
  });
}
