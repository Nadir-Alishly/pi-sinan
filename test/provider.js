import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

export async function scriptedProvider(t, agentDir) {
  const replies = ["Graph reviewed", { outcome: "planned", summary: "Plan", handoffs: { "plan-build": "Proposal" } },
    { outcome: "ready", summary: "Build", handoffs: { "build-review": "Implementation" } }, { outcome: "approved", summary: "Ready for review" }];
  const provider = createServer((req, res) => {
    req.resume();
    const chunk = (delta, finish_reason) => `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "local", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    const reply = replies.shift();
    if (reply?.providerError) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: reply.providerError } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (reply?.hold) return;
    if (reply?.writeFixture) {
      const call = { index: 0, id: "fixture_write", type: "function", function: { name: "write", arguments: JSON.stringify({ path: "partial.txt", content: "started once" }) } };
      res.end(chunk({ role: "assistant", tool_calls: [call] }, null) + chunk({}, "tool_calls") + "data: [DONE]\n\n");
      return;
    }
    res.end(chunk({ role: "assistant", content: JSON.stringify(reply ?? {}) }, null) + chunk({}, "stop") + "data: [DONE]\n\n");
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  mkdirSync(agentDir);
  const api = { baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, api: "openai-completions", apiKey: "fixture" };
  writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: {
    fixture: { ...api, models: [{ id: "local" }] },
    second: { ...api, name: "Local Reasoner", models: [{ id: "local", reasoning: true, thinkingLevelMap: { off: null, minimal: null } }] },
  } }));
  return replies;
}
