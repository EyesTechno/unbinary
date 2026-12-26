import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeWord, temporaryFolder } from "./helpers.js";

const PROGRAM = join(import.meta.dirname, "..", "bin", "unbinary.js");
const word = (text) => makeWord(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);

// Writes the files in a folder that is not a repository, and compares them.
function compare(t, files, options = [], change = () => {}) {
  const folder = temporaryFolder(t);
  const temporary = join(folder, "temporary");
  mkdirSync(temporary);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
  change(folder);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(folder, "none"), GIT_CONFIG_NOSYSTEM: "1" };
  Object.assign(env, { TMPDIR: temporary, TEMP: temporary, TMP: temporary, GIT_DIR: join(folder, "wrong") });
  const args = [PROGRAM, "compare", ...options, ...Object.keys(files)];
  const result = spawnSync(process.execPath, args, { cwd: folder, env, encoding: "utf8" });
  assert.deepEqual(readdirSync(temporary), []);
  return result;
}

test("shows the diff of two files outside a repository", (t) => {
  const { status, stdout, stderr } = compare(t, {
    "old $1.docx": word("In 30 days."),
    "it's new.docx": word("In 14 days."),
  });
  assert.equal(stderr, "");
  assert.equal(status, 1);
  assert.match(stdout, /^diff --git a\/old \$1\.docx b\/it's new\.docx$/m);
  assert.match(stdout, /^-In 30 days\.\n\+In 14 days\.$/m);
  assert.match(stdout, /^-\d+ bytes, sha256 [\da-f]{64}\n\+\d+ bytes, sha256 [\da-f]{64}$/m);
});

test("prints nothing if the files are the same", (t) => {
  const { status, stdout, stderr } = compare(t, { "a.docx": word("a"), "b.docx": word("a") });
  assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: "", stderr: "" });
});

test("--word-diff marks just the words", (t) => {
  const { stdout } = compare(t, { "a.docx": word("In 30 days."), "b.docx": word("In 14 days.") }, ["--word-diff"]);
  assert.match(stdout, /^In \[-30-\]\{\+14\+\} days\.$/m);
});

test("compares a file that it cannot read by its checksum", (t) => {
  const { status, stdout } = compare(t, { "a.docx": word("In 30 days."), "b.docx": Buffer.from([0, 1]) });
  assert.equal(status, 1);
  assert.match(stdout, /^\+unbinary could not read this file: .* 2 bytes, sha256 [\da-f]{64}$/m);
});

test("says when a file is missing", (t) => {
  const { status, stdout, stderr } = compare(t, { "a.docx": word("a") }, ["missing.docx"]);
  assert.deepEqual({ status, stdout }, { status: 2, stdout: "" });
  assert.match(stderr, /^ENOENT.*missing\.docx/);
});
