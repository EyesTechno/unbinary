// The texts of the page. To add a language, copy texts/en.js, translate it and add it here.
import en from "./texts/en.js";
import es from "./texts/es.js";

export const TEXTS = { en, es };
export const NAMES = { en: "English", es: "Español" };
const SAVED = "unbinary-lang";
const asked = new URLSearchParams(globalThis.location?.search);
// Inside another page, which has its own title and language: ?embed&lang=es.
export const isEmbedded = asked.has("embed");

function preferred() {
  if (isEmbedded && Object.hasOwn(TEXTS, asked.get("lang"))) return asked.get("lang");
  // The page of a language, such as es/, is always in that language.
  const own = globalThis.document?.documentElement.lang;
  if (own && own !== "en") return own;
  try {
    const saved = localStorage.getItem(SAVED);
    if (Object.hasOwn(TEXTS, saved)) return saved;
  } catch {
    // The browser blocks storage.
  }
  return (
    (globalThis.navigator?.languages ?? [])
      .map((name) => name.slice(0, 2))
      .find((name) => Object.hasOwn(TEXTS, name)) ?? "en"
  );
}

export let lang = preferred();
export let t = TEXTS[lang];

export function setLang(name) {
  lang = name;
  t = TEXTS[name];
  try {
    localStorage.setItem(SAVED, name);
  } catch {
    // It only lasts for this visit.
  }
}

// The reasons and the names of sections come in English from the code of the command line.
export function translateReason(reason) {
  for (const [pattern, translation] of t.reasons) {
    const match = pattern.exec(reason);
    if (match) return translation.replace("$1", () => match[1]);
  }
  return reason;
}

// "== Header (word/header1.xml)" is only "Header" here.
export function translateTitle(line) {
  const title = line.slice(3).replace(/ \([^()]*\.x?(ht)?ml\)$/, "");
  const [pattern, translation] = t.titles.find(([pattern]) => pattern.test(title)) ?? [];
  return pattern ? title.replace(pattern, translation) : title;
}
