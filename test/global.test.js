import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.js";
import { makeWord, temporaryFolder } from "./helpers.js";

const word = (text) => makeWord(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);
const CHANGE = /^-In 30 days\.\n\+In 14 days\.$/m;

const git = (folder, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: folder, encoding: "utf8" });

async function run(folder, ...args) {
  const output = { out: "", error: "" };
  const code = await main(args, { write: (text) => (output.out += text) }, { write: (text) => (output.error += text) }, folder);
  return { code, ...output };
}

// A home folder of its own, so the tests never change the one of the person who runs them.
function useHome(t) {
  const home = join(temporaryFolder(t), "it's a $home");
  mkdirSync(home);
  const changes = {
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_SYSTEM: join(home, "system"),
    GIT_CONFIG_NOSYSTEM: undefined,
    XDG_CONFIG_HOME: undefined,
    XDG_DATA_HOME: undefined,
  };
  const before = Object.keys(changes).map((name) => [name, process.env[name]]);
  const apply = ([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value));
  Object.entries(changes).forEach(apply);
  t.after(() => before.forEach(apply));
  return home;
}

function makeRepository(t) {
  const folder = temporaryFolder(t);
  git(folder, "init", "-q");
  writeFileSync(join(folder, "a.docx"), word("In 30 days."));
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "First");
  writeFileSync(join(folder, "a.docx"), word("In 14 days."));
  return folder;
}

test("--global works in every repository, and remove leaves everything as it was", async (t) => {
  const home = useHome(t);
  const folder = makeRepository(t);
  const config = join(home, ".gitconfig");
  writeFileSync(config, "[core]\n\tpager = cat\n");

  assert.match((await run(folder, "setup", "--global", "--dry-run")).out, /^It would write:/);
  assert.equal(existsSync(join(home, ".local")), false);
  assert.equal((await run(folder, "status", "--global")).code, 1);

  assert.match((await run(home, "setup", "--global")).out, /in all your repositories\.\nTo undo it, use "remove --global"/);
  assert.match(git(folder, "diff"), CHANGE);
  assert.match(git(makeRepository(t), "diff"), CHANGE);
  assert.equal(readFileSync(join(folder, ".git", "config"), "utf8").includes("unbinary"), false);
  for (const args of [["status"], ["status", "--global"]]) {
    const { code, out } = await run(folder, ...args);
    assert.equal(code, 0);
    assert.match(out, /^It is on in all your repositories, for /);
  }

  assert.match((await run(home, "remove", "--global")).out, /^Removed/);
  assert.equal(readFileSync(config, "utf8"), "[core]\n\tpager = cat\n");
  assert.equal(existsSync(join(home, ".config", "git", "attributes")), false);
  assert.equal(existsSync(join(home, ".local", "share", "unbinary")), false);
  assert.match(git(folder, "diff"), /Binary files/);
  assert.match((await run(home, "remove", "--global")).out, /nothing to remove/);
});

test("--global keeps the attributes file of the user, wherever it is", async (t) => {
  const home = useHome(t);
  const folder = makeRepository(t);
  git(home, "config", "--global", "core.attributesFile", "~/my attributes");
  const attributes = join(home, "my attributes");
  writeFileSync(attributes, "*.txt text\n");
  await run(folder, "setup", "--global", "--only", "docx");
  assert.match(git(folder, "diff"), CHANGE);
  assert.ok(readFileSync(attributes, "utf8").startsWith("*.txt text\n# unbinary: start\n"));
  await run(folder, "remove", "--global");
  assert.equal(readFileSync(attributes, "utf8"), "*.txt text\n");
});

test("--global finds the attributes file that git uses, whatever file says where it is", async (t) => {
  const home = useHome(t);
  const folder = makeRepository(t);
  const attributes = join(home, "my attributes");
  const setting = "[core]\n\tattributesFile = ~/my attributes\n";
  const cases = [
    { ".gitconfig": "[include]\n\tpath = other\n", other: setting },
    { ".gitconfig": "", other: "", system: setting },
  ];
  for (const files of cases) {
    writeFileSync(attributes, "*.txt text\n");
    for (const [name, text] of Object.entries(files)) writeFileSync(join(home, name), text);
    await run(folder, "setup", "--global");
    assert.match(git(folder, "diff"), CHANGE);
    assert.equal((await run(folder, "status", "--global")).code, 0);
    await run(folder, "remove", "--global");
    assert.equal(readFileSync(attributes, "utf8"), "*.txt text\n");
    for (const [name, text] of Object.entries(files)) assert.equal(readFileSync(join(home, name), "utf8"), text);
  }
});

test("the setup of a repository works on top of --global, also with its own attributes", async (t) => {
  const home = useHome(t);
  const folder = makeRepository(t);
  writeFileSync(join(folder, ".gitattributes"), "*.docx binary\n");
  await run(home, "setup", "--global");
  assert.match(git(folder, "diff"), /Binary files/);
  await run(folder, "setup");
  assert.match(git(folder, "diff"), CHANGE);
  await run(folder, "remove");
  assert.match((await run(folder, "status")).out, /all your repositories/);
});

test("--global makes diff=astextplain work, unless the system already has it", async (t) => {
  const home = useHome(t);
  const folder = makeRepository(t);
  writeFileSync(join(folder, ".gitattributes"), "*.docx diff=astextplain\n");
  const windowsLines = () => readFileSync(join(home, ".gitconfig"), "utf8").match(/astextplain/g);
  assert.match(git(folder, "diff"), /Binary files/);
  await run(home, "setup", "--global");
  await run(home, "setup", "--global");
  assert.match(git(folder, "diff"), CHANGE);
  await run(home, "remove", "--global");
  assert.equal(windowsLines(), null);

  writeFileSync(join(home, "system"), '[diff "astextplain"]\n\ttextconv = astextplain\n');
  await run(home, "setup", "--global");
  assert.equal(windowsLines(), null);
  await run(home, "remove", "--global");

  // What the user has stays too.
  writeFileSync(join(home, "system"), "");
  git(home, "config", "--global", "diff.astextplain.binary", "true");
  await run(home, "setup", "--global");
  await run(home, "remove", "--global");
  assert.equal(git(home, "config", "--global", "--get-regexp", "astextplain"), "diff.astextplain.binary true\n");
  git(home, "config", "--global", "diff.astextplain.textconv", "cat");
  await run(home, "setup", "--global");
  await run(home, "remove", "--global");
  assert.equal(git(home, "config", "--global", "diff.astextplain.textconv"), "cat\n");
});
