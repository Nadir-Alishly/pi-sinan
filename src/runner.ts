import { randomBytes } from "node:crypto";
import { realpathSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { findProject, projectPort } from "./project.js";
import { loadSdk } from "./session.js";

const root = realpathSync(process.cwd());
if (findProject(root) !== root) throw new Error("Not a Sinan project");
await loadSdk(process.argv[2]);
const host = "127.0.0.1";
const port = projectPort(root);
const token = randomBytes(32).toString("hex");
const status = { root, pid: process.pid };
const server = createServer((req, res) => {
  const { origin, authorization } = req.headers;
  res.setHeader("Cache-Control", "no-store");
  if (req.headers.host !== `${host}:${port}` || (origin && origin !== `http://${host}:${port}`)
      || authorization !== `Bearer ${token}`) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === "GET" && req.url === "/status") {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(status));
  } else if (req.method === "GET" && req.url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`event: ready\ndata: ${JSON.stringify(status)}\n\n`);
    const heartbeat = setInterval(() => res.write(": alive\n\n"), 15000);
    res.once("close", () => clearInterval(heartbeat));
  } else {
    res.writeHead(404).end();
  }
});

server.once("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EADDRINUSE") throw error;
  // Another client won the startup race. The caller verifies project identity.
});
server.listen(port, host, () => {
  const path = join(root, ".sinan/runner.json");
  const temp = `${path}.${process.pid}`;
  writeFileSync(temp, JSON.stringify({ ...status, token }), { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
});
