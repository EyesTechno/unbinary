import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { folderOf, makePage } from "../../page/head.js";
import { TEXTS } from "../../page/i18n.js";

const root = new URL("../../", import.meta.url);
const filesIn = (folder) =>
  readdirSync(new URL(folder, root))
    .filter((name) => name.endsWith(".js"))
    .map((name) => folder + name);
// The reasons of convert.js are only for the command line.
const code = [
  ...filesIn("src/").filter((name) => name !== "src/convert.js"),
  ...filesIn("formats/"),
  "page/comparison.js",
  "page/worker.js",
  "page/memory.js",
].map((name) => readFileSync(new URL(name, root), "utf8"));

test("every language has the same texts", () => {
  const shape = (value) => {
    if (Array.isArray(value)) return "list";
    // translate.test.js looks at the phrases.
    return typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value).map(([name, item]) => [name, name === "phrases" ? "phrases" : shape(item)]),
        )
      : typeof value;
  };
  const { en, ...others } = TEXTS;
  for (const texts of Object.values(others)) {
    assert.deepEqual(shape(texts), shape(en));
    assert.deepEqual(texts.about.length, en.about.length);
  }
});

test("every reason has a translation", () => {
  const reasons = code.flatMap((text) =>
    [...text.matchAll(/(?:Unreadable\(|TooLarge\(|problem: |REASON = |ONLY_COMMAND = )(["`])(.+?)\1/g)].map(
      ([, , reason]) => reason,
    ),
  );
  assert.ok(reasons.length > 45, String(reasons.length));
  for (const { reasons: translations } of Object.values(TEXTS).filter((texts) => texts !== TEXTS.en)) {
    for (const reason of reasons) {
      // The ones of SQLite do not get to the page, and the one of formulas only inside one.
      if (/^(SQLite says|function )/.test(reason)) continue;
      const example = reason.replaceAll(/\$\{LIMITS[^}]*\}/g, "20000").replaceAll(/\$\{[^}]*\}/g, "word/document.xml");
      assert.ok(
        translations.some(([pattern]) => pattern.test(example)),
        example,
      );
    }
  }
});

test("the page of each language has its texts, the others and the rules that block connections", () => {
  const template = readFileSync(new URL("page/index.html", root), "utf8");
  for (const [lang, texts] of Object.entries(TEXTS)) {
    const html = makePage(template, lang);
    assert.match(html, /default-src 'none';.*connect-src 'none';/);
    assert.doesNotMatch(html, /unsafe|https?:(?!\/\/(eyestechno\.github\.io|github\.com|www\.w3\.org|schema\.org)\b)/);
    assert.ok(
      html.includes(`<html lang="${lang}">`) &&
        html.includes(`<title>${texts.pageTitle}</title>`) &&
        html.includes(`>${texts.title}</h1>`),
    );
    const url = `https://eyestechno.github.io/unbinary/${folderOf(lang)}`;
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`));
    // Each page has to say the same about all of them, or search engines do not use it.
    const languages = [...html.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map(([, name, href]) => [name, href]);
    assert.deepEqual(languages, [
      ["en", "https://eyestechno.github.io/unbinary/"],
      ["es", "https://eyestechno.github.io/unbinary/es/"],
      ["x-default", "https://eyestechno.github.io/unbinary/"],
    ]);
    const about = JSON.parse(/<script type="application\/ld\+json">(.*)<\/script>/.exec(html)[1]);
    assert.deepEqual([about.url, about.description, about.inLanguage], [url, texts.description, lang]);
    const picture = readFileSync(new URL(`page/share-${lang}.png`, root));
    assert.deepEqual([picture.readUInt32BE(16), picture.readUInt32BE(20)], [1200, 630]);
    // What people see of it in a search.
    assert.ok(texts.pageTitle.length <= 60 && texts.description.length <= 165, lang);
  }
});
