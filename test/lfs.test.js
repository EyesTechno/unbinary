import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.js";
import { git, ignoreGitConfig, makeWord, temporaryFolder } from "./helpers.js";

ignoreGitConfig();

// Commits a pointer, and puts the content where Git LFS does.
function commitFile(folder, storage, content) {
  const id = createHash("sha256").update(content).digest("hex");
  const object = join(storage, "objects", id.slice(0, 2), id.slice(2, 4), id);
  mkdirSync(dirname(object), { recursive: true });
  writeFileSync(object, content);
  writeFileSync(
    join(folder, "a.docx"),
    `version https://git-lfs.github.com/spec/v1\noid sha256:${id}\nsize ${content.length}\n`,
  );
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "Change");
  return { id, object };
}

for (const setting of [undefined, "other"]) {
  test(`shows the content of Git LFS files, with lfs.storage ${setting}`, async (t) => {
    const folder = temporaryFolder(t);
    git(folder, "init", "-q");
    if (setting) git(folder, "config", "lfs.storage", setting);
    await main(["setup"], { write() {} }, process.stderr, folder);
    const storage = join(folder, ".git", setting ?? "lfs");
    const word = (text) => makeWord(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);
    const old = commitFile(folder, storage, word("In 30 days."));
    const damaged = commitFile(folder, storage, Buffer.from([0, 1]));
    const last = commitFile(folder, storage, word("In 14 days."));
    mkdirSync(join(folder, "sub"));

    const between = git(join(folder, "sub"), "diff", "HEAD~2", "HEAD");
    assert.match(between, /^-In 30 days\.\n\+In 14 days\.$/m);
    assert.ok(between.includes(`sha256 ${last.id}`));
    // The size and the checksum are the ones of the content too.
    assert.ok(git(folder, "show").includes(`2 bytes, sha256 ${damaged.id}`));

    rmSync(old.object);
    const missing = git(folder, "diff", "HEAD~2", "HEAD");
    assert.ok(missing.includes(`-oid sha256:${old.id}`));
    assert.match(missing, /^\+In 14 days\.$/m);
  });
}
