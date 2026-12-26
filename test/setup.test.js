import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.js";
import { captureOutput, makeWord, temporaryFolder } from "./helpers.js";

const word = (text) => makeWord(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);

// The configuration of the person who runs the tests must not change the results, or be changed.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(import.meta.dirname, "no-such-file"), GIT_CONFIG_NOSYSTEM: "1" });

const git = (folder, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd: folder,
    encoding: "utf8",
  });

// A repository with a Word file that changed.
function makeRepository(t) {
  const folder = join(temporaryFolder(t), "it's a $repo");
  mkdirSync(folder);
  git(folder, "init", "-q");
  writeFileSync(join(folder, "contract.docx"), word("Payment is due in 30 days."));
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "First");
  writeFileSync(join(folder, "contract.docx"), word("Payment is due in 14 days."));
  return folder;
}

async function run(folder, ...args) {
  const { output, streams } = captureOutput();
  const code = await main(args, ...streams, folder);
  return { code, ...output };
}

const CHANGE = /^-Payment is due in 30 days\.\n\+Payment is due in 14 days\.$/m;
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

test("setup makes git diff readable, and remove leaves everything as it was", async (t) => {
  const folder = makeRepository(t);
  const files = [join(folder, ".git", "config"), join(folder, ".git", "info", "attributes")];
  mkdirSync(join(folder, ".git", "info"), { recursive: true });
  writeFileSync(files[1], "*.txt text");
  const before = files.map(read);
  assert.match(git(folder, "diff"), /Binary files/);

  const { code, out } = await run(folder, "setup");
  assert.equal(code, 0);
  for (const text of ["diff.unbinary.textconv = sh ", "*.[dD][oO][cC][xX] diff=unbinary", ...files])
    assert.ok(out.includes(text), text);
  assert.match(git(folder, "diff"), CHANGE);
  assert.equal(git(folder, "status", "--porcelain"), " M contract.docx\n");

  // Again, as after an update.
  await run(folder, "setup");
  assert.equal(read(files[1]).match(/unbinary: start/g).length, 1);
  assert.match(git(folder, "diff"), CHANGE);

  assert.match((await run(folder, "remove")).out, /^Removed/);
  assert.equal(read(files[0]), before[0]);
  assert.equal(read(files[1]).trimEnd(), before[1]);
  assert.equal(existsSync(join(folder, ".git", "unbinary")), false);
  assert.match(git(folder, "diff"), /Binary files/);
  assert.match((await run(folder, "remove")).out, /nothing to remove/);
});

test("setup works from its own copy, and keeps the old one if it fails", async (t) => {
  const folder = makeRepository(t);
  await run(folder, "setup");
  const program = join(folder, ".git", "unbinary");
  const setUpAgain = () =>
    spawnSync(process.execPath, [join(program, "bin", "unbinary.js"), "setup"], { cwd: folder, encoding: "utf8" });
  assert.equal(setUpAgain().status, 0);
  assert.match(git(folder, "diff"), CHANGE);

  rmSync(join(program, "LICENSE"));
  assert.equal(setUpAgain().status, 2);
  assert.match(git(folder, "diff"), CHANGE);
  assert.deepEqual(
    readdirSync(join(folder, ".git")).filter((name) => name.startsWith("unbinary")),
    ["unbinary"],
  );
});

test("setup and remove keep every byte of the attributes that are not theirs", async (t) => {
  const folder = makeRepository(t);
  const path = join(folder, ".git", "info", "attributes");
  mkdirSync(join(folder, ".git", "info"), { recursive: true });
  const own = Buffer.from("caf\xe9.txt text\r\n*.mine -diff\n", "latin1");
  writeFileSync(path, own);
  await run(folder, "setup");
  const text = readFileSync(path, "latin1");
  await run(folder, "remove");
  assert.deepEqual(readFileSync(path), own);

  // Without the last line, with one more in the middle, or with the ends of lines of Windows.
  const added = "*.other text\n";
  const changes = [
    text.replace("# unbinary: end\n", added),
    text.replace("*.[pP][nN][gG]", `${added}$&`),
    `${text.replaceAll("\n", "\r\n")}${added}`,
  ];
  for (const changed of changes) {
    assert.ok(changed.includes(added));
    writeFileSync(path, changed, "latin1");
    await run(folder, "setup");
    assert.equal(read(path).match(/unbinary: start/g).length, 1);
    assert.match(git(folder, "diff"), CHANGE);
    await run(folder, "remove");
    const left = readFileSync(path, "latin1").replaceAll("\r", "");
    assert.equal(left, "caf\xe9.txt text\n*.mine -diff\n*.other text\n");
  }
});

test(
  "remove keeps a link to the attributes, and cleans the file",
  { skip: process.platform === "win32" },
  async (t) => {
    const folder = makeRepository(t);
    const path = join(folder, ".git", "info", "attributes");
    const real = join(folder, "..", "my attributes");
    mkdirSync(join(folder, ".git", "info"), { recursive: true });
    writeFileSync(real, "");
    symlinkSync(real, path);
    await run(folder, "setup");
    assert.match(git(folder, "diff"), CHANGE);
    await run(folder, "remove");
    assert.equal(read(path), "");
    assert.equal(read(real), "");
  },
);

test("it works in the history, from a subfolder, in a worktree and after moving the repository", async (t) => {
  const folder = makeRepository(t);
  mkdirSync(join(folder, "sub"));
  await run(join(folder, "sub"), "setup");
  git(folder, "commit", "-qam", "Second");
  assert.match(git(folder, "log", "-p", "-1"), CHANGE);
  assert.match(git(join(folder, "sub"), "show"), CHANGE);
  const tree = join(folder, "..", "tree");
  git(folder, "worktree", "add", "-q", tree);
  assert.match(git(tree, "show"), CHANGE);
  git(folder, "worktree", "remove", tree);
  renameSync(folder, `${folder} moved`);
  assert.match(git(`${folder} moved`, "show"), CHANGE);
});

test("--dry-run writes nothing", async (t) => {
  const folder = makeRepository(t);
  const before = read(join(folder, ".git", "config"));
  assert.match((await run(folder, "setup", "--dry-run")).out, /^It would write:/);
  assert.equal(read(join(folder, ".git", "config")), before);
  assert.equal(existsSync(join(folder, ".git", "unbinary")), false);
});

test("reads names in upper case, also where git tells them apart", async (t) => {
  const folder = makeRepository(t);
  await run(folder, "setup");
  for (const ignoreCase of ["true", "false"]) {
    const output = git(
      folder,
      "-c",
      `core.ignorecase=${ignoreCase}`,
      "check-attr",
      "diff",
      "A.DOCX",
      "a.Docx",
      "a.DB3",
      "a.docxx",
    );
    assert.deepEqual(output.match(/\w+$/gm), ["unbinary", "unbinary", "unbinary", "unspecified"]);
  }
});

test("--only leaves the other files as they were", async (t) => {
  const folder = makeRepository(t);
  assert.equal((await run(folder, "setup", "--only", ".PLIST, docx")).code, 0);
  const attributes = join(folder, ".git", "info", "attributes");
  assert.deepEqual(read(attributes).match(/^\*.*$/gm), [
    "*.[pP][lL][iI][sS][tT] diff=unbinary",
    "*.[dD][oO][cC][xX] diff=unbinary",
  ]);
  assert.match(git(folder, "diff"), CHANGE);
  writeFileSync(join(folder, ".git", "unbinary", "src", "cli.js"), "older");
  assert.match((await run(folder, "status")).out, /use "setup --only plist,docx" again/);

  await run(folder, "setup", "--only", "xlsx");
  assert.match(git(folder, "diff"), /Binary files/);
  const wrong = await run(folder, "setup", "--only", "docx,nope");
  assert.equal(wrong.code, 2);
  assert.match(wrong.error, /^unbinary does not read nope\. It reads .*docx.*\.\n$/);
  assert.equal((await run(folder, "setup", "--only", "")).code, 2);
  assert.match(git(folder, "diff"), /Binary files/);

  await run(folder, "setup");
  assert.match(git(folder, "diff"), CHANGE);
});

test("status says if it is on, and if it needs a new setup", async (t) => {
  const folder = makeRepository(t);
  const off = { code: 1, out: 'It is off in this repository. To turn it on, use "setup".\n', error: "" };
  assert.deepEqual(await run(folder, "status"), off);

  await run(folder, "setup");
  const on = await run(folder, "status");
  assert.equal(on.code, 0);
  assert.match(on.out, /^It is on in this repository, for .*\*\.docx/);
  assert.match(on.out, /, the same as this one\n/);
  assert.ok(on.out.includes(`${process.execPath.replaceAll("\\", "/")} ${process.version}\n`));

  const program = join(folder, ".git", "unbinary");
  writeFileSync(join(program, "bin", "node-path"), "/no/such/node\n");
  assert.match((await run(folder, "status")).out, /\/no\/such\/node is not there\. It uses "node" instead, v\d/);
  writeFileSync(join(program, "src", "cli.js"), "older");
  const old = await run(folder, "status");
  assert.equal(old.code, 1);
  assert.match(old.out, /not the same version as this one\n[^]*use "setup" again\.\n$/);

  await run(folder, "remove");
  assert.deepEqual(await run(folder, "status"), off);
});

test("reads files with a name that looks like an option", async (t) => {
  const folder = makeRepository(t);
  await run(folder, "setup");
  renameSync(join(folder, "contract.docx"), join(folder, "-contract.docx"));
  git(folder, "add", "--intent-to-add", ".");
  assert.match(git(folder, "diff", "--", "./-contract.docx"), /^\+Payment is due in 14 days\.$/m);
});

test("a change of the ends of lines is one line and not all of them", async (t) => {
  const folder = makeRepository(t);
  const path = join(folder, "a.plist");
  const lines = ["<plist>", "<true/>", "</plist>", ""];
  // Git gives the old version with CRLF, but the program that saved the file only used LF.
  git(folder, "config", "core.autocrlf", "true");
  writeFileSync(path, lines.join("\r\n"));
  git(folder, "add", ".");
  writeFileSync(path, lines.join("\n").replace("true", "false"));
  await run(folder, "setup");
  const changes = (text) => text.match(/^[-+](?![-+]).*$/gm);
  assert.deepEqual(changes(git(folder, "diff", "a.plist")), ["-<true/>", "+<false/>", "-(all the lines end in CRLF)"]);

  git(folder, "config", "core.autocrlf", "false");
  writeFileSync(path, lines.join("\r\n"));
  assert.deepEqual(changes(git(folder, "diff", "a.plist")), ["+(all the lines end in CRLF)"]);
});

test("git diff still works when a file is damaged", async (t) => {
  const folder = makeRepository(t);
  await run(folder, "setup");
  writeFileSync(join(folder, "contract.docx"), word("x").subarray(0, 100));
  assert.match(git(folder, "diff"), /^\+unbinary could not read this file: .* 100 bytes, sha256 [\da-f]{64}$/m);
  rmSync(join(folder, "contract.docx"));
  assert.match(git(folder, "diff"), /^-Payment/m);
});

test("git diff still works when the program does not", async (t) => {
  const folder = makeRepository(t);
  await run(folder, "setup");
  rmSync(join(folder, ".git", "unbinary", "src"), { recursive: true });
  const lines = git(folder, "diff").match(/^[+-]unbinary could not run\. .* \d+ bytes, git hash [\da-f]{40}$/gm);
  assert.equal(lines.length, 2);
  assert.notEqual(lines[0].slice(1), lines[1].slice(1));
});

test("the command prints no warnings", () => {
  const program = join(import.meta.dirname, "..", "bin", "unbinary.js");
  const { stderr, stdout } = spawnSync(process.execPath, [program, "setup", "--dry-run"], { encoding: "utf8" });
  assert.match(stdout, /^It would write:/);
  assert.equal(stderr, "");
});

test("says which version of Node.js it needs", (t) => {
  const folder = makeRepository(t);
  const program = join(import.meta.dirname, "..", "bin", "unbinary.js");
  const older = 'data:text/javascript,Object.defineProperty(process, "version", { value: "v20.19.0" })';
  const { status, stderr } = spawnSync(process.execPath, ["--import", older, program, "setup"], {
    cwd: folder,
    encoding: "utf8",
  });
  assert.deepEqual([status, stderr], [2, "unbinary needs Node.js 22.13 or later, and this is v20.19.0.\n"]);
  assert.match(git(folder, "diff"), /Binary files/);
});

test("ends without an error if nobody reads the rest", async (t) => {
  const path = join(temporaryFolder(t), "long.docx");
  writeFileSync(path, word("a".repeat(1_000_000)));
  const program = join(import.meta.dirname, "..", "bin", "unbinary.js");
  const child = spawn(process.execPath, [program, "show", path]);
  let errors = "";
  child.stderr.on("data", (text) => (errors += text));
  child.stdout.once("data", () => child.stdout.destroy());
  const [code] = await once(child, "close");
  assert.deepEqual([code, errors], [0, ""]);
});

test("shows what git says if it does not trust the repository or cannot write its settings", async (t) => {
  const folder = makeRepository(t);
  process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1";
  try {
    assert.match((await run(folder, "setup")).error, /dubious ownership[^]*safe\.directory/);
  } finally {
    delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER;
  }
  writeFileSync(join(folder, ".git", "config.lock"), "");
  const { code, error } = await run(folder, "setup");
  assert.equal(code, 2);
  assert.match(error, /^error: could not lock config file [^\n]*\n$/);
  assert.match(git(folder, "diff"), /Binary files/);
});

test("explains wrong uses", async (t) => {
  const folder = temporaryFolder(t);
  // So that git does not find a repository in a folder above.
  process.env.GIT_CEILING_DIRECTORIES = join(folder, "..");
  t.after(() => delete process.env.GIT_CEILING_DIRECTORIES);
  assert.deepEqual(await run(folder, "setup"), {
    code: 2,
    out: "",
    error: "This folder is not in a git repository.\n",
  });
  for (const args of [
    ["show"],
    ["other"],
    ["toString"],
    ["compare", "x"],
    ["show", "x", "--word-diff"],
    ["setup", "x"],
    ["remove", "--dry-run"],
    ["status", "x"],
    ["--wrong"],
  ]) {
    assert.equal((await run(folder, ...args)).code, 2, args.join(" "));
  }
  assert.equal((await run(folder)).code, 0);
  assert.match((await run(folder, "show", "no-file")).error, /ENOENT/);
  // Without the command, or with one that does not exist.
  writeFileSync(join(folder, "a.docx"), word("In 30 days."));
  for (const args of [["a.docx"], ["other"], ["other", "a.docx"]]) {
    const { code, out, error } = await run(folder, ...args);
    assert.deepEqual({ code, out }, { code: 2, out: "" }, args.join(" "));
    assert.match(error, /^Readable git diff for/, args.join(" "));
  }
});
