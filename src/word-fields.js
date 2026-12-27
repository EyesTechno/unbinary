import { linkOf } from "./links.js";
import { contents } from "./office.js";
import { isPageField, isPageNumber, PAGE_NUMBER } from "./page-numbers.js";

const CODES = new Set(["w:instrText", "w:delInstrText"]);
// Pictures and text boxes. The paragraphs inside have their own fields.
const GRAPHICS = new Set(["w:drawing", "w:pict", "w:object"]);
const RESULTS = new Set(["w:t", "w:delText", ...GRAPHICS]);
const NOTHING = new Set();

const joined = (items) => items.flatMap(({ children }) => children).join("");

// What the fields of a Word paragraph change in its text: what to show before some elements, in their place and after
// them.
export function shownFields(paragraph) {
  const shown = { before: new Map(), instead: new Map(), after: new Map() };
  for (const { code, results } of fieldsOf(paragraph)) {
    if (isPageField(code)) addNumber(shown, results);
    else addLink(shown, linkOf(code), results);
  }
  return shown;
}

// The number can be in pieces.
function addNumber({ instead }, results) {
  const texts = results.filter(({ name }) => name === "w:t");
  if (!isPageNumber(joined(texts))) return;
  texts.forEach((item, index) => instead.set(item, index === 0 ? PAGE_NUMBER : ""));
}

function addLink({ before, after }, url, results) {
  if (url === undefined || results.length === 0) return;
  before.set(results[0], "[");
  after.set(results.at(-1), `](${url})`);
}

// The code of each field, such as "PAGEREF _Toc123 \h", and the elements of its last result.
function* fieldsOf(paragraph) {
  const open = [];
  for (const item of piecesOf(paragraph)) {
    const { name, attributes } = item;
    if (name === "w:fldSimple") {
      yield { code: attributes["w:instr"] ?? "", results: [...piecesOf(item)].filter(isResult) };
    } else if (name === "w:fldChar") {
      const closed = readSign(attributes["w:fldCharType"], open);
      if (closed) yield closed;
    } else if (CODES.has(name)) {
      if (open.length > 0) open.at(-1).code += joined([item]);
    } else if (isResult(item)) {
      for (const field of open) if (field.isResult) field.results.push(item);
    }
  }
}

const isResult = ({ name }) => RESULTS.has(name);

// Gives the field that ends here, if one does.
function readSign(type, open) {
  if (type === "begin") open.push({ code: "", results: [], isResult: false });
  else if (type !== "separate") return open.pop();
  else if (open.length > 0) open.at(-1).isResult = true;
  return undefined;
}

function* piecesOf(element) {
  for (const item of contents(element, NOTHING)) {
    yield item;
    if (!GRAPHICS.has(item.name)) yield* piecesOf(item);
  }
}
