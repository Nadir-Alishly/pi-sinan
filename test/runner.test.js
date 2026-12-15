import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { connect } from "../dist/client.js";
import { initProject } from "../dist/project.js";

test("concurrent clients share one detached runner and recover after a crash", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sinan-runner-"));
  process.env.HOME = home;
  const root = join(home, "workspace");
  mkdirSync(root);
  initProject(root);
  let runner, other;
  t.after(() => {
    if (other) process.kill(other.pid);
    if (runner) process.kill(runner.pid);
    rmSync(home, { force: true, recursive: true });
  });
  const client = async () => {
    const script = 'import {connect} from "./dist/client.js"; console.log((await connect(process.argv[1])).pid)';
    const result = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, root]);
    return Number(result.stdout);
  };
  const pids = await Promise.all([client(), client()]);
  runner = await connect(join(root, ".sinan"));
  assert.deepEqual(pids, [runner.pid, runner.pid]);
  const url = runner.origin + "/status";
  const headers = { Authorization: `Bearer ${runner.token}` };
  assert.equal((await fetch(url)).status, 403);
  const unknown = await fetch(runner.origin + "/command", { method: "POST", headers,
    body: JSON.stringify({ action: "switchProject", root: home }) });
  assert.equal(unknown.status, 400);
  const second = join(home, "second");
  mkdirSync(second);
  other = await connect(initProject(second));
  assert.equal((await fetch(other.origin + "/status", { headers })).status, 403);
  assert.equal((await fetch(url, { headers: { ...headers, Origin: "http://another.local" } })).status, 403);
  const events = await fetch(runner.origin + "/events", { headers });
  const stream = events.body.getReader();
  assert.match(new TextDecoder().decode((await stream.read()).value), /event: ready/);
  const old = runner;
  process.kill(old.pid, "SIGKILL");
  runner = undefined;
  await stream.read().catch(() => {});
  runner = await connect(root);
  assert.notEqual(runner.pid, old.pid);
  assert.equal((await fetch(url, { headers })).status, 403);
});
