import { createHash } from "node:crypto";
import { accessSync, appendFileSync, constants, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export const libraryRoot = () => join(homedir(), ".sinan");

// shortcut: a busy project port blocks startup; add port negotiation if collisions become common.
// The OS arbitrates concurrent launches and releases the binding after a crash.
export function projectPort(root: string) {
  return 15000 + createHash("sha256").update(root).digest().readUInt32BE() % 16000;
}

export function directory(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700, recursive: true });
  if (!lstatSync(path).isDirectory()) throw new Error(`Expected a directory, not a link or file: ${path}`);
}

export function findProject(cwd: string) {
  let root = realpathSync(cwd);
  while (true) {
    const state = join(root, ".sinan");
    if (state !== libraryRoot() && lstatSync(state, { throwIfNoEntry: false })?.isDirectory()
        && lstatSync(join(state, "settings.json"), { throwIfNoEntry: false })?.isFile()) return root;
    if (root === dirname(root)) return undefined;
    root = dirname(root);
  }
}

function projectIndex() {
  const file = join(libraryRoot(), "projects.jsonl");
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && !info.isFile()) throw new Error("Invalid project index");
  const paths = new Set<string>();
  if (info) for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    const path = JSON.parse(line);
    if (typeof path === "string" && isAbsolute(path)) paths.add(path);
  }
  return { file, paths };
}

export function rememberProject(root: string) {
  const { file, paths } = projectIndex();
  if (!paths.has(root)) appendFileSync(file, JSON.stringify(root) + "\n", { mode: 0o600 });
}

export function knownProjects() {
  return [...projectIndex().paths].filter((root) => {
    try { return findProject(root) === root; }
    catch { return false; } // Unmounted, renamed and inaccessible projects are not selectable.
  });
}

export function initProject(cwd: string) {
  const root = realpathSync(cwd);
  const state = join(root, ".sinan");
  if (root === realpathSync(homedir())) throw new Error("Choose a project directory other than your home folder.");
  directory(libraryRoot());
  for (const kind of ["agents", "jobs", "workflows"]) directory(join(libraryRoot(), kind));
  directory(state);
  // A nested ignore file also protects projects initialized before git init.
  const ignore = join(state, ".gitignore");
  const existing = lstatSync(ignore, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new Error(`Expected a regular file: ${ignore}`);
  const rules = existing ? readFileSync(ignore, "utf8") : "";
  if (rules.trimEnd().split("\n").at(-1) !== "*") {
    appendFileSync(ignore, rules ? "\n*\n" : "*\n", { mode: 0o600 });
  }
  directory(join(state, "tasks"));
  const settings = join(state, "settings.json");
  const info = lstatSync(settings, { throwIfNoEntry: false });
  if (info && !info.isFile()) throw new Error(`Expected a regular file: ${settings}`);
  if (!info) writeFileSync(settings, '{\n  "mode": "ask"\n}\n', { flag: "wx", mode: 0o600 });
  rememberProject(root);
  return root;
}

export function attachment(root: string, path: string) {
  const expanded = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  const absolute = isAbsolute(expanded);
  let target: string;
  try {
    target = realpathSync(absolute ? expanded : join(root, expanded));
    accessSync(target, constants.R_OK);
  } catch {
    throw new Error(`File not found or unreadable: ${path}`);
  }
  if (!statSync(target).isFile()) throw new Error(`Choose a regular file: ${path}`);
  const name = relative(root, target);
  if (isAbsolute(name) || name.split(sep)[0] === "..") {
    if (!absolute) throw new Error(`Use an absolute path or ~/ for files outside the project: ${path}`);
    return target;
  }
  return name;
}
