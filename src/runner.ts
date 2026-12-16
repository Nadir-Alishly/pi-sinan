import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { attachmentLimits } from "./tasks.js";
import { Service } from "./service.js";
import { join } from "node:path";
import { connect } from "./client.js";
import { findProject, knownProjects, projectPort } from "./project.js";
import { loadSdk, runnerModels } from "./session.js";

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
async function readCommand(req: IncomingMessage) {
  const type = req.headers["content-type"] ?? "";
  const multipart = type.startsWith("multipart/form-data;");
  const limit = 1_000_000 + (multipart ? attachmentLimits.bytes : 0);
  const tooLarge = multipart ? "Choose up to 25 MiB of files per task." : "Command too large";
  if (Number(req.headers["content-length"]) > limit) throw new Error(tooLarge);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error(tooLarge);
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (!multipart) return JSON.parse(body.toString("utf8"));
  const form = await new Response(body, { headers: { "Content-Type": type } }).formData();
  const command = form.get("command");
  const uploads = form.getAll("files");
  if (typeof command !== "string" || Buffer.byteLength(command) > 1_000_000 || !uploads.length) throw new Error("Invalid file upload");
  const cmd = JSON.parse(command);
  if (cmd?.action !== "create") throw new Error("Only new tasks can accept attachments");
  return { action: "create", request: { ...cmd.request, uploads } };
}

const server = createServer(async (req, res) => {
  const { origin, authorization } = req.headers;
  res.setHeader("Cache-Control", "no-store");
  if (req.headers.host !== `${host}:${port}` || (origin && origin !== `http://${host}:${port}`)) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === "GET" && (req.url === "/" || /^\/assets\/[\w.-]+\.(js|css|webp)$/.test(req.url ?? ""))) {
    const asset = new URL(`./web${req.url === "/" ? "/index.html" : req.url}`, import.meta.url);
    if (!existsSync(asset)) { res.writeHead(404).end(); return; }
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.url?.endsWith(".webp")) {
      res.setHeader("Content-Type", "image/webp");
      res.setHeader("Cache-Control", "private, max-age=86400");
    } else {
      res.setHeader("Content-Type", req.url === "/" ? "text/html" : req.url?.endsWith(".js") ? "text/javascript" : "text/css");
    }
    res.end(readFileSync(asset));
    return;
  }
  if (authorization !== `Bearer ${token}`) {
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
      const cmd = await readCommand(req);
      service ??= runnerModels(pi, root).then(({ runtime, warning }) => {
        const service = new Service(root, pi, runtime, notify, warning);
        service.restore();
        return service;
      });
      let result;
      if (cmd?.action === "projects") result = knownProjects();
      else if (cmd?.action === "switchProject") {
        if (!knownProjects().includes(cmd.root)) throw new Error("Open this project in Pi first");
        const target = await connect(cmd.root, process.argv[2]);
        if (target.root !== cmd.root) throw new Error("Project has moved");
        result = { url: `${target.origin}/#${target.token}` };
      } else result = await (await service).command(cmd);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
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
