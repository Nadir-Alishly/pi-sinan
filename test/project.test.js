import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { attachment, findProject, initProject, knownProjects, libraryRoot } from "../dist/project.js";

test("init is repeatable, local to each project and independent of Git", (t) => {
  const home = mkdtempSync(join(tmpdir(), "sinan-home-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  process.env.HOME = home;
  const one = join(home, "one"), two = join(home, "two");
  mkdirSync(one);
  mkdirSync(two);
  assert.throws(() => initProject(home));
  const git = (...args) => execFileSync("git", args, { cwd: two, encoding: "utf8" });
  git("init", "-q");
  mkdirSync(join(two, ".sinan"));
  writeFileSync(join(two, ".sinan/.gitignore"), "# keep");
  for (const root of [one, two]) {
    assert.equal(findProject(root), undefined);
    assert.equal(initProject(root), root);
    assert.equal(findProject(join(root, ".sinan/tasks")), root);
    const settings = join(root, ".sinan/settings.json");
    writeFileSync(settings, '{"mode":"auto"}');
    initProject(root);
    assert.equal(readFileSync(settings, "utf8"), '{"mode":"auto"}');
  }
  assert.deepEqual(readdirSync(libraryRoot()).sort(), ["agents", "jobs", "projects.jsonl", "workflows"]);
  assert.deepEqual(knownProjects(), [one, two]);
  writeFileSync(join(two, ".sinan/tasks/local"), "private");
  assert.deepEqual(readdirSync(join(one, ".sinan/tasks")), []);
  assert.equal(readFileSync(join(two, ".sinan/.gitignore"), "utf8"), "# keep\n*\n");
  assert.equal(git("status", "--porcelain"), "");
  writeFileSync(join(one, "brief.md"), "request");
  symlinkSync(join(one, "brief.md"), join(two, "link"));
  assert.equal(attachment(one, "./brief.md"), "brief.md");
  assert.equal(attachment(one, join(one, "brief.md")), "brief.md");
  assert.equal(attachment(two, join(one, "brief.md")), join(one, "brief.md"));
  assert.equal(attachment(two, "~/one/brief.md"), join(one, "brief.md"));
  assert.throws(() => attachment(two, join(one, "absent")), /not found.*absent/);
  assert.throws(() => attachment(two, one), /regular file/);
  for (const path of ["missing", "..", "../one/brief.md", "link"]) {
    assert.throws(() => attachment(two, path));
  }
  rmSync(one, { recursive: true });
  assert.deepEqual(knownProjects(), [two]);
});
