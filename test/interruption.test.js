import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "../dist/client.js";
import { installStarter } from "../dist/library.js";
import { initProject } from "../dist/project.js";
import { scriptedProvider } from "./provider.js";

test("a runner killed after a Pi write does not replay the interrupted job", { timeout: 25000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sinan-interrupted-"));
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  const replies = await scriptedProvider(t, process.env.PI_CODING_AGENT_DIR);
  replies.splice(2, 2, { writeFixture: true }, { hold: true }, "unexpected retry");
  const root = join(home, "workspace");
  mkdirSync(root);
  initProject(root);
  installStarter({ provider: "fixture", id: "local" });
  let runner = await connect(root);
  t.after(() => {
    if (runner) process.kill(runner.pid);
    rmSync(home, { force: true, recursive: true });
  });
  async function send(action, args) {
    const res = await fetch(`${runner.origin}/command`, { method: "POST", headers: { Authorization: `Bearer ${runner.token}` }, body: JSON.stringify({ action, ...args }) });
    const value = await res.json();
    assert.equal(res.ok, true, value.error);
    return value;
  }
  const task = await send("create", { request: { text: "Write a test file", workflow: "starter" } });
  await send("select", { task: task.id, answer: task.confirmation });
  const file = join(root, "partial.txt");
  for (let i = 0; i < 160 && (!existsSync(file) || replies.length > 1); i++) await delay(50);
  assert.equal(readFileSync(file, "utf8"), "started once");
  assert.equal(replies.length, 1);
  const old = runner.pid;
  process.kill(old, "SIGKILL");
  runner = undefined;
  await delay(100);
  runner = await connect(root);
  assert.notEqual(runner.pid, old);
  const { run } = await send("inspect", { task: task.id });
  assert.equal(run.status, "blocked");
  assert.equal(run.attempts.at(-1).question.kind, "interrupted");
  assert.match(run.attempts.at(-1).question.text, /write/);
  await send("cancel", { task: task.id });
  assert.equal(readFileSync(file, "utf8"), "started once");
  assert.equal(replies.length, 1);
});
