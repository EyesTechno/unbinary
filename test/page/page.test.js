import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { TEXTS } from "../../page/i18n.js";

const root = new URL("../../", import.meta.url);
const filesIn = (folder) => readdirSync(new URL(folder, root)).filter((name) => name.endsWith(".js")).map((name) => folder + name);
// The reasons of convert.js are only for the command line.
const code = [...filesIn("src/").filter((name) => name !== "src/convert.js"), ...filesIn("formats/"), "page/comparison.js", "page/worker.js", "page/memory.js"].map((name) =>
  readFileSync(new URL(name, root), "utf8"),
);

test("every language has the same texts", () => {
  const shape = (value) => {
    if (Array.isArray(value)) return "list";
    return typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, shape(item)])) : typeof value;
  };
  const { en, ...others } = TEXTS;
  for (const texts of Object.values(others)) {
    assert.deepEqual(shape(texts), shape(en));
    assert.deepEqual(texts.about.length, en.about.length);
    assert.equal(texts.partNames.length, en.partNames.length);
  }
});

test("every reason has a translation", () => {
  const reasons = code.flatMap((text) => [...text.matchAll(/(?:Unreadable\(|TooLarge\(|problem: |REASON = |ONLY_COMMAND = )(["`])(.+?)\1/g)].map(([, , reason]) => reason));
  assert.ok(reasons.length > 45, String(reasons.length));
  for (const { reasons: translations } of Object.values(TEXTS).filter((texts) => texts !== TEXTS.en)) {
    for (const reason of reasons) {
      // The ones of SQLite do not get to the page, and the one of formulas only inside one.
      if (/^(SQLite says|function )/.test(reason)) continue;
      const example = reason.replaceAll(/\$\{LIMITS[^}]*\}/g, "20000").replaceAll(/\$\{[^}]*\}/g, "word/document.xml");
      assert.ok(translations.some(([pattern]) => pattern.test(example)), example);
    }
  }
});

test("the page and the rules that block connections are in place", () => {
  const html = readFileSync(new URL("page/index.html", root), "utf8");
  assert.match(html, /default-src 'none';.*connect-src 'none';/);
  assert.doesNotMatch(html, /unsafe|https?:(?!\/\/(eyestechno\.github\.io|github\.com|www\.w3\.org)\/)/);
});
