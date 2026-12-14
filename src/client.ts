import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { findProject } from "./project.js";

export interface Runner {
  root: string;
  pid: number;
  origin: string;
  token: string;
}

// shortcut: a busy project port blocks startup; add port negotiation if collisions become common.
// The OS arbitrates concurrent launches and releases the binding after a crash.
export function projectPort(root: string) {
  return 15000 + createHash("sha256").update(root).digest().readUInt32BE() % 16000;
}

export async function connect(cwd: string): Promise<Runner> {
  const root = findProject(cwd);
  if (!root) throw new Error("Run /sinan init first.");
  const origin = `http://127.0.0.1:${projectPort(root)}`;
  let started = false;
  let failure: Error | undefined;
  for (let i = 0; i < 100; i++) {
    if (failure) throw failure;
    try {
      const file = join(root, ".sinan/runner.json");
      if (realpathSync(file) !== file) throw new Error("Invalid runner path");
      const { token, pid } = JSON.parse(readFileSync(file, "utf8"));
      const response = await fetch(`${origin}/status`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(1000), redirect: "error",
      });
      if (response.ok) {
        const status = await response.json();
        if (status.root === root && status.pid === pid) return { root, pid, origin, token };
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && !(error instanceof TypeError)) throw error;
    }
    if (!started) {
      const child = spawn(process.execPath, [fileURLToPath(new URL("./runner.js", import.meta.url))], {
        cwd: root, detached: true, stdio: "ignore",
      });
      child.on("error", (error) => { failure = error; });
      child.on("exit", (code) => {
        if (code) failure = new Error(`Sinan runner exited with code ${code}`);
      });
      child.unref();
      started = true;
    }
    await delay(50);
  }
  throw new Error(`Cannot start Sinan for ${root}. Check whether ${origin} is already in use.`);
}
