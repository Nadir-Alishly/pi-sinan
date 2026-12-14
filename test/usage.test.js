import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { taskUsage, projectUsage } from "../dist/usage.js";
import { buckets, totals } from "../dist/totals.js";

const now = new Date(2026, 0, 3, 12);
function row(key, date, cost, priced = true) {
  return { agent: "ada", role: "worker", priced, event: { type: "message_end", message: {
    responseId: key, timestamp: date.getTime(), role: "assistant", usage: { totalTokens: 12, cost: { total: cost } },
  } } };
}

test("deduplicate resumed messages without combining projects or pricing unknown calls at zero", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sinan-usage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(project, rows) {
    const id = randomUUID();
    const dir = join(root, project, ".sinan/tasks", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "task.json"), JSON.stringify({ id, created: now.getTime() }));
    writeFileSync(join(dir, "activity.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n"));
    return dir;
  }
  const first = row("a", now, 2.15);
  const supervisor = { ...row("b", now, 0.1), role: "supervisor" };
  const dir = save("one", [first, supervisor, first, row("c", now, 0)]);
  assert.deepEqual(totals(taskUsage(dir)), { tokens: 36, cost: 2.25 });
  save("one", [row("d", now, 0, false)]);
  save("two", [row("a", now, 1)]);
  assert.deepEqual(totals(projectUsage(join(root, "one"))), { tokens: 48, cost: null });
  assert.deepEqual(totals(projectUsage(join(root, "two"))), { tokens: 12, cost: 1 });
});

test("local time buckets include midnight once, exclude future dates and preserve empty periods", () => {
  const rows = [new Date(2025, 11, 27), new Date(2025, 11, 28), new Date(2026, 0, 1), now, new Date(2026, 0, 4)]
    .map((v) => ({ time: v.getTime(), tokens: 1, cost: 1 }));
  const counts = (period) => buckets(rows, period, now).map((b) => b.rows.length);
  assert.deepEqual(counts("Week"), [1, 0, 0, 0, 1, 0, 1]);
  assert.deepEqual(counts("Month"), [0, 0, 1, 3]);
  assert.deepEqual(counts("Year"), [2, ...Array(11).fill(0)]);
  assert.deepEqual(totals([]), { tokens: 0, cost: null });
});
