import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";

test("Pi discovers one /sinan command before and after reload", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "sinan-pi-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: join(cwd, "agent"),
    settingsManager: SettingsManager.inMemory(),
    additionalExtensionPaths: [process.cwd()],
  });
  for (let i = 0; i < 2; i++) {
    await loader.reload();
    const { extensions, errors } = loader.getExtensions();
    assert.deepEqual(errors, []);
    const commands = extensions.flatMap((ext) => [...ext.commands.values()]);
    const matches = commands.filter((cmd) => cmd.name === "sinan");
    assert.equal(matches.length, 1);
    const notices = [];
    await matches[0].handler("help", { cwd, ui: { notify: (text) => notices.push(text) } });
    assert.match(notices[0], /\/sinan help/);
  }
});
