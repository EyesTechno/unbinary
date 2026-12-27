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
function fieldsOf(paragraph) {
  const open = new OpenFields();
  return [...piecesOf(paragraph)].flatMap((item) => open.read(item) ?? []);
}

const isResult = ({ name }) => RESULTS.has(name);

// The fields that did not end yet. A field can have others inside.
class OpenFields {
  #fields = [];

  // Reads the next element of the paragraph. Gives the field that ends with it, if one does.
  read(item) {
    const { name, attributes } = item;
    if (name === "w:fldSimple") {
      return { code: attributes["w:instr"] ?? "", results: [...piecesOf(item)].filter(isResult) };
    }
    if (name === "w:fldChar") return this.#readSign(attributes["w:fldCharType"]);
    if (CODES.has(name) && this.#fields.length > 0) this.#fields.at(-1).code += joined([item]);
    if (isResult(item)) this.#addResult(item);
    return undefined;
  }

  #readSign(type) {
    if (type === "begin") this.#fields.push({ code: "", results: [], hasResult: false });
    else if (type !== "separate") return this.#fields.pop();
    else if (this.#fields.length > 0) this.#fields.at(-1).hasResult = true;
    return undefined;
  }

  #addResult(item) {
    for (const { hasResult, results } of this.#fields) if (hasResult) results.push(item);
  }
}

function* piecesOf(element) {
  for (const item of contents(element, NOTHING)) {
    yield item;
    if (!GRAPHICS.has(item.name)) yield* piecesOf(item);
  }
}
