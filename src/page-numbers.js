import { descendants } from "./office.js";

// What the text shows in the place of a number of page. Programs count them again when the text moves, so one new
// paragraph can change all the ones of the table of contents.
export const PAGE_NUMBER = "[number]";

const FIELD = /^\s*(page|numpages|sectionpages|pageref)\b/i;
const NUMBER = /^\s*(\d+|[ivxlcdm]+)\s*$/i;

// If the code of a field, such as "PAGEREF _Toc123 \h", gives a number of page.
export const isPageField = (code) => FIELD.test(code);
// The result can also be an error, or empty, and then it has to be seen.
export const isPageNumber = (text) => NUMBER.test(text);

// The last number of a line in a table of contents that has no fields, after a tab.
export const withoutPageNumber = (line) => line.replace(/\t(\d+|[ivxlcdm]+)$/i, `\t${PAGE_NUMBER}`);

const TEXTS = new Set(["w:t", "w:instrText", "w:fldChar", "w:fldSimple"]);
const joined = (items) => items.flatMap(({ children }) => children).join("");

// The texts of a Word paragraph that are a number of page, with what to show for each one. The number can be in pieces.
export function pageNumbersOf(paragraph) {
  const shown = new Map();
  const add = (code, texts) => {
    if (!isPageField(code) || !isPageNumber(joined(texts))) return;
    texts.forEach((item, index) => shown.set(item, index === 0 ? PAGE_NUMBER : ""));
  };
  const open = [];
  for (const item of descendants(paragraph)) {
    if (!TEXTS.has(item.name)) continue;
    if (item.name === "w:fldSimple") {
      const texts = [...descendants(item)].filter(({ name }) => name === "w:t");
      add(item.attributes["w:instr"] ?? "", texts);
    } else if (item.name === "w:instrText") {
      if (open.length > 0) open.at(-1).code += joined([item]);
    } else if (item.name === "w:t") {
      for (const field of open) if (field.isResult) field.texts.push(item);
    } else readSign(item.attributes["w:fldCharType"], open, add);
  }
  return shown;
}

function readSign(type, open, add) {
  if (type === "begin") open.push({ code: "", texts: [], isResult: false });
  else if (open.length === 0) return;
  else if (type === "separate") open.at(-1).isResult = true;
  else {
    const { code, texts } = open.pop();
    add(code, texts);
  }
}
