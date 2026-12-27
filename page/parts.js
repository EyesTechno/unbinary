// What changed in the parts inside a file, such as its pictures, and in the pages of a PDF.
import { escapeUnsafe } from "../src/escape.js";
import { make } from "./elements.js";
import { t } from "./i18n.js";

const MOST_PARTS = 200;

// What each part inside a file is. The changes in the ones of SEEN are not in the lines of the result.
const PARTS = [
  [/(^|\/)media\/|^Pictures\/|\.(png|jpe?g|gif|emf|wmf|svg)$/i, "picture"],
  [/(^|\/)theme\//, "theme"],
  [/^\(charts\)$/, "charts"],
  [/vbaProject|^\(macros\)$/, "macros"],
  [/^\(text and formats\)$/, "shown"],
  [/^\(settings and properties\)$/, "saved"],
];
const SEEN = ["picture", "charts", "theme", "macros"];
// These are not the name of a file inside, but many of them together.
const TOGETHER = /^\((text and formats|settings and properties|charts|macros)\)$/;
const partOf = (name) => PARTS.find(([pattern]) => pattern.test(name))?.[1];

// The pages of a PDF are numbers, and the parts of the others are names.
const arePages = (parts) => typeof parts[0].name === "number";

// What is different and is not in the lines, in one sentence, or undefined if there is nothing to say.
export function tellRest({ parts, looks }, hasLines) {
  if (looks.length > 0) return t.looks(looks);
  if (parts.length === 0 || arePages(parts)) return undefined;
  const kinds = parts.map(({ name }) => partOf(name));
  const seen = SEEN.map((kind) => [kind, kinds.filter((one) => one === kind).length]).filter(([, count]) => count > 0);
  if (seen.length > 0) return t.alsoDifferent(seen.map(([kind, count]) => t.seenParts[kind](count)));
  if (hasLines) return undefined;
  return kinds.every((kind) => kind === "saved") ? t.onlySaved : t.onlyLook;
}

export function showParts(parts) {
  const isPages = arePages(parts);
  const items = parts.slice(0, MOST_PARTS).map(isPages ? makePage : makePart);
  if (parts.length > MOST_PARTS) items.push(make("li", { textContent: t.others(parts.length - MOST_PARTS) }));
  const title = isPages ? t.pagesTitle : t.partsTitle;
  return make(
    "details",
    {},
    make("summary", { textContent: title(parts.length) }),
    make("p", { textContent: isPages ? t.pagesText : t.partsText }),
    make("ul", { className: "parts" }, ...items),
  );
}

const makePage = ({ name, kind }) => make("li", { textContent: t.page(name) + t.partKinds[kind] });

function makePart({ name, kind }) {
  const about = t.partNames[partOf(name)];
  if (TOGETHER.test(name)) return make("li", { textContent: about });
  const text = (about ? `: ${about}` : "") + t.partKinds[kind];
  return make("li", {}, make("code", { textContent: escapeUnsafe(name) }), text);
}
