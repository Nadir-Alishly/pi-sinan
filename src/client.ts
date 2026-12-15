import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { findProject, projectPort, rememberProject } from "./project.js";

export interface Runner {
  root: string;
  pid: number;
  origin: string;
  token: string;
}

export async function connect(cwd: string, sdkDir?: string): Promise<Runner> {
  const root = findProject(cwd);
  if (!root) throw new Error("Run /sinan init first.");
  rememberProject(root);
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
      const packageDir = sdkDir ?? (await import("@earendil-works/pi-coding-agent")).getPackageDir();
      const child = spawn(process.execPath, [fileURLToPath(new URL("./runner.js", import.meta.url)), packageDir], {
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
