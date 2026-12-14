import { randomBytes } from "node:crypto";
import { realpathSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { Service } from "./service.js";
import { join } from "node:path";
import { findProject, projectPort } from "./project.js";
import { loadSdk } from "./session.js";

const root = realpathSync(process.cwd());
if (findProject(root) !== root) throw new Error("Not a Sinan project");
const pi = await loadSdk(process.argv[2]);
const streams = new Set<ServerResponse>();
const notify = () => { for (const res of streams) res.write("event: update\ndata: {}\n\n"); };
let service: Promise<Service> | undefined;
const host = "127.0.0.1";
const port = projectPort(root);
const token = randomBytes(32).toString("hex");
const status = { root, pid: process.pid };
const server = createServer(async (req, res) => {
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
    streams.add(res);
    res.once("close", () => { clearInterval(heartbeat); streams.delete(res); });
  } else if (req.method === "POST" && req.url === "/command") {
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1_000_000) throw new Error("Command too large");
      }
      service ??= pi.ModelRuntime.create().then((runtime) => {
        const service = new Service(root, pi, runtime, notify);
        service.restore();
        return service;
      });
      const result = await (await service).command(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(error) }));
    }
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
