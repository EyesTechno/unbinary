import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { loadFormats } from "../src/formats.js";

const folder = (path) => new URL(`../${path}/`, import.meta.url);
const namesIn = (path, end) =>
  readdirSync(folder(path))
    .map((name) => name.slice(0, -end.length))
    .sort();

const formats = await loadFormats();

test("each format has a file, tests and docs with its name", () => {
  const ids = formats.map(({ id }) => id);
  assert.deepEqual(ids, namesIn("formats", ".js"));
  assert.deepEqual(namesIn("test/formats", ".test.js"), ids);
  assert.deepEqual(namesIn("docs/formats", ".md"), ids);
});

for (const { id, title, extensions, matches, lines } of formats) {
  test(`${id} is complete`, () => {
    assert.ok(title && typeof matches === "function" && typeof lines === "function");
    assert.ok(extensions.length > 0);
    for (const extension of extensions) assert.match(extension, /^[a-z\d]+$/);

    const docs = readFileSync(new URL(`${id}.md`, folder("docs/formats")), "utf8");
    assert.ok(docs.startsWith(`# ${title}\n`));
    const sections = docs.match(/^## .*/gm);
    assert.deepEqual(sections, ["## What it shows", "## What it does not show", "## How it was checked"]);
    for (const extension of extensions) assert.ok(docs.includes(`\`.${extension}\``), extension);
  });
}

test("no two formats use the same extension", () => {
  const all = formats.flatMap(({ extensions }) => extensions);
  assert.equal(new Set(all).size, all.length);
});
