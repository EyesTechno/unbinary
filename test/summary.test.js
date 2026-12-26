import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { summarize } from "../src/summary.js";
import { makeWord, temporaryFolder } from "./helpers.js";

const word = (...texts) => makeWord(texts.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join(""));

Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(import.meta.dirname, "no-such-file"), GIT_CONFIG_NOSYSTEM: "1" });

const git = (folder, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: folder, stdio: "pipe" });

// A repository with two commits: these files, and then what `change` does to them.
function makeRepository(t, files, change) {
  const folder = temporaryFolder(t);
  git(folder, "init", "-q");
  const write = (name, content) => writeFileSync(join(folder, name), content);
  mkdirSync(join(folder, "docs"));
  for (const [name, content] of Object.entries(files)) write(name, content);
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "First", "--allow-empty");
  change(write, folder);
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "Second", "--allow-empty");
  return folder;
}

test("writes the files that changed, are new, were deleted or have a new name", async (t) => {
  const long = Array.from({ length: 50 }, (_, index) => `Line ${index}`);
  const files = {
    "docs/a.docx": word("In 30 days."),
    "gone.docx": word("Old"),
    "same.docx": word("Same"),
    "moved.docx": word("Moved"),
  };
  const folder = makeRepository(t, files, (write, root) => {
    write("docs/a.docx", word("In 14 days."));
    rmSync(join(root, "gone.docx"));
    write("NEW.DOCX", word("New", ...long));
    write("code.txt", "text");
    renameSync(join(root, "moved.docx"), join(root, "moved again.docx"));
  });
  const { files: count, markdown } = await summarize(folder, "HEAD^1");
  assert.equal(count, 3);
  assert.deepEqual(markdown.match(/<h3>.*/g), [
    "<h3><code>NEW.DOCX</code></h3>",
    "<h3><code>docs/a.docx</code></h3>",
    "<h3><code>gone.docx</code></h3>",
  ]);
  assert.match(markdown, /^-In 30 days\.\n\+In 14 days\.$/m);
  assert.match(markdown, /^--- \/dev\/null\n\+\+\+ b\/NEW\.DOCX$/m);
  assert.match(markdown, /^-Old$/m);
});

test("the text and the names cannot add Markdown or HTML", async (t) => {
  const name = process.platform === "win32" ? "a&b.docx" : "<b>&\n\n# b.docx";
  const folder = makeRepository(t, {}, (write) => write(name, word("```", "`````", "&lt;img src=x&gt;")));
  const { markdown } = await summarize(folder, "HEAD^1");
  const [heading, , fence, ...lines] = markdown.trimEnd().split("\n");
  const shown = process.platform === "win32" ? "a&amp;b.docx" : "&lt;b&gt;&amp;\\n\\n# b.docx";
  assert.equal(heading, `<h3><code>${shown}</code></h3>`);
  assert.equal(fence, "``````diff");
  assert.equal(
    lines.findIndex((line) => line.includes("``````")),
    lines.length - 1,
  );
});

test("leaves out files that are text, which GitHub shows", async (t) => {
  const folder = makeRepository(t, { "a.plist": "<plist>1</plist>\n" }, (write) =>
    write("a.plist", "<plist>2</plist>\r\n"),
  );
  assert.deepEqual(await summarize(folder, "HEAD^1"), { files: 0, markdown: "" });
});

test("stays below the size that GitHub takes", async (t) => {
  const long = Array.from({ length: 200 }, (_, index) => `Línea ${index}`);
  const folder = makeRepository(t, {}, (write) =>
    ["a", "b", "c"].forEach((name) => write(`${name}.docx`, word(name, ...long))),
  );
  const { files, markdown } = await summarize(folder, "HEAD^1", { file: 1000, total: 2000 });
  assert.equal(files, 1);
  assert.match(markdown, /\n``` *\n\n<p>This is only the start\./);
  assert.match(markdown, /There was no room for 2 more/);
  assert.ok(Buffer.byteLength(markdown) < 1500);
});

test("the files of the first commit are new, unless the history is not complete", async (t) => {
  const folder = makeRepository(t, { "a.docx": word("1") }, (write) => write("a.docx", word("2")));
  const clone = join(temporaryFolder(t), "clone");
  git(folder, "clone", "-q", "--depth=1", pathToFileURL(folder).href, clone);
  await assert.rejects(summarize(clone, "HEAD^1"), /fetch-depth: 2/);

  git(folder, "reset", "-q", "--soft", "HEAD^1");
  const { files, markdown } = await summarize(folder, "HEAD^1");
  assert.equal(files, 1);
  assert.match(markdown, /^--- \/dev\/null\n\+\+\+ b\/a\.docx$/m);
  assert.match(markdown, /^\+1$/m);
  await assert.rejects(summarize(folder, "HEAD~5"), /There is no commit HEAD~5/);
});

test("the action writes the summary and the count, and explains a missing commit", (t) => {
  const folder = makeRepository(t, { "a.docx": word("1") }, (write) => write("a.docx", word("2")));
  const run = (base) => {
    const env = {
      ...process.env,
      GITHUB_STEP_SUMMARY: join(folder, "summary"),
      GITHUB_OUTPUT: join(folder, "output"),
      INPUT_BASE: base,
    };
    return spawnSync(process.execPath, [join(import.meta.dirname, "..", "action", "main.js")], {
      cwd: folder,
      env,
      encoding: "utf8",
    });
  };
  assert.deepEqual([run("").status, readFileSync(join(folder, "output"), "utf8")], [0, "files=1\n"]);
  assert.match(readFileSync(join(folder, "summary"), "utf8"), /^-1\n\+2$/m);
  const { status, stdout } = run("HEAD~5");
  assert.equal(status, 1);
  assert.match(stdout, /^::error::There is no commit HEAD~5\. Use "fetch-depth: 2"/);
});
