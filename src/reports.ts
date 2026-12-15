import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { placement, type Attempt, type Result, type Run } from "./engine.js";
import { reportInstructions } from "./session.js";

const report = z.object({
  outcome: z.string().min(1), summary: z.string().trim().min(1),
  artifacts: z.array(z.string()).default([]),
  handoffs: z.record(z.string(), z.string().trim().min(1)).default({}),
});

function routes(run: Run, a: Attempt) {
  const from = placement(run, a);
  return run.flow.edges.filter((e) => e.from === a.node).map(({ bends, ...edge }) => {
    const to = run.flow.nodes.find((n) => n.id === edge.to);
    return { ...edge, handoff: from.kind === "job" && to?.kind === "job" && from.agent !== to.agent };
  });
}

export function jobPrompt(dir: string, run: Run, a: Attempt, skill: string) {
  const ref = (id: number) => join(dir, "attempts", `${id}.json`);
  const inputs = a.inputs.map((id) => ({ from: run.attempts[id - 1].node, record: ref(id) }));
  return `${skill}\n${reportInstructions}\nUse only the connections for your chosen outcome.\n` + JSON.stringify({
    placement: a.node, request: join(dir, "request.json"), inputs, feedback: a.feedback?.map(ref), routes: routes(run, a),
  });
}

export function checkReport(run: Run, a: Attempt, text: string) {
  const value = report.parse(JSON.parse(text));
  const edges = routes(run, a).filter((e) => e.outcome === value.outcome);
  if (!edges.length) throw new Error("Unknown outcome");
  const expected = edges.filter((e) => e.handoff).map((e) => e.id);
  if (Object.keys(value.handoffs).length !== expected.length || expected.some((key) => !Object.hasOwn(value.handoffs, key))) {
    throw new Error(`Supply handoffs for exactly these connections: ${JSON.stringify(expected)}`);
  }
  return value;
}

export function storeReport(dir: string, a: Attempt, value: z.infer<typeof report>): Result {
  const folder = join(dir, "handoffs", String(a.id));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const handoffs = Object.fromEntries(Object.entries(value.handoffs).map(([key, body]) => {
    const path = join(folder, `${key}.md`);
    writeFileSync(path, body, { mode: 0o600, flag: "wx" });
    return [key, path];
  }));
  return { ...value, handoffs };
}
