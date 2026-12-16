import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedProvider } from "./provider.js";

test("the tarball loads in Pi without local SDK peers and leaves a working runner", { timeout: 30000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sinan-package-"));
  const cwd = join(home, "project");
  const record = join(cwd, ".sinan/runner.json");
  mkdirSync(cwd);
  t.after(() => {
    if (existsSync(record)) process.kill(JSON.parse(readFileSync(record, "utf8")).pid);
    rmSync(home, { force: true, recursive: true });
  });
  const packed = execFileSync("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", home], { encoding: "utf8" }).trim();
  execFileSync("npm", ["install", "--prefix", home, "--offline", "--omit=peer", "--ignore-scripts", "--no-audit", "--no-fund", join(home, packed)], { cwd: home });
  const pkg = join(home, "node_modules/pi-sinan");
  assert.equal(existsSync(join(home, "node_modules/@earendil-works/pi-coding-agent")), false);
  const replies = await scriptedProvider(t, join(home, "agent"));
  const child = spawn(process.execPath, [resolve("node_modules/.bin/pi"), "--mode", "rpc", "--model", "fixture/local", "--no-session", "-e", pkg], {
    cwd, env: { HOME: home, PI_CODING_AGENT_DIR: join(home, "agent"), PATH: process.env.PATH, PI_OFFLINE: "1" },
  });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function rpc(id, data) {
    child.stdin.write(JSON.stringify({ id, ...data }) + "\n");
    for (;;) {
      const line = await lines.next();
      assert.equal(line.done, false, "Pi closed before the command completed");
      const event = JSON.parse(line.value);
      if (event.type === "response" && event.id === id) {
        assert.equal(event.success, true, event.error);
        return event.data;
      }
    }
  }
  const { commands } = await rpc("list", { type: "get_commands" });
  assert.ok(commands.some((entry) => entry.name === "sinan"));
  for (const action of ["init", "status"]) {
    const result = await rpc(action, { type: "prompt", message: `/sinan ${action}` });
    assert.equal(result.disposition, "handled");
  }
  child.stdin.end();
  await new Promise((resolve) => child.once("close", resolve));
  const { token } = JSON.parse(readFileSync(record, "utf8"));
  const { projectPort } = await import("../dist/project.js");
  const origin = `http://127.0.0.1:${projectPort(cwd)}`;
  assert.match(await (await fetch(origin)).text(), /<title>Sinan/);
  for (let i = 1; i <= 7; i++) {
    const res = await fetch(`${origin}/assets/pattern-${i}.webp`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/webp");
    assert.match(res.headers.get("cache-control"), /max-age=\d+/);
    const image = Buffer.from(await res.arrayBuffer());
    assert.equal(image.toString("ascii", 8, 12), "WEBP");
    assert.ok(image.length < 400 * 1024);
  }
  const send = async (action, args) => {
    const res = await fetch(`${origin}/command`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ action, ...args }) });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    return result;
  };
  assert.equal((await send("choices")).workflows[0].id, "starter");
  const draft = { id: "inspect", name: "Inspect", skill: "Verify the evidence", outcomes: ["verified"] };
  replies.unshift(draft);
  const generated = await send("generate", { kind: "jobs", provider: "fixture", model: "local", prompt: "Draft a verification job" });
  assert.equal(generated.jobs[0].skill, draft.skill);
  assert.ok(!(await send("library")).jobs.some((j) => j.id === draft.id));
  await send("settings", { settings: { workflow: "starter" } });
  const task = await send("create", { request: { text: "Check an offline example" } });
  assert.equal(task.status, "confirm", task.selection.reason);
  await send("select", { task: task.id, answer: task.confirmation });
  let state;
  for (let i = 0; i < 100; i++) {
    state = await send("inspect", { task: task.id });
    if (state.run.status !== "running") break;
    await delay(50);
  }
  assert.equal(state.run.status, "waiting", state.run.reason);
  assert.equal(replies.length, 0);
  const answer = { task: task.id, attempt: state.run.attempts.at(-1).id, outcome: "accept" };
  const results = await Promise.allSettled([send("decide", answer), send("decide", answer)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await send("inspect", { task: task.id })).run.status, "success");
});
