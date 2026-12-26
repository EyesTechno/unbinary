import { Lexer } from "./pdf-lexer.js";
import { Word } from "./pdf-values.js";

// The instructions that draw a page, such as "/F1 12 Tf" or "(text) Tj": some values and a word that says what to do.

// How many numbers these ones need. Damaged ones can have others.
const SIZES = { cm: 6, Tm: 6, Td: 2, TD: 2, Tf: 1, Tc: 1, Tw: 1, Tz: 1, TL: 1, Ts: 1 };
// The rest that matter for text and images. Most of the ones in a drawing are lines and colors.
const OTHERS = new Set(["q", "Q", "BT", "gs", "T*", "Tj", "TJ", "'", '"', "BMC", "BDC", "EMC", "Do"]);

// Only the ones that matter, as { word, values }.
export function* instructionsOf(content) {
  const lexer = new Lexer(content);
  let values = [];
  for (let item = lexer.read(); item !== undefined; item = lexer.read()) {
    if (!(item instanceof Word)) {
      values.push(item);
      continue;
    }
    const { word } = item;
    if (word === "BI") skipImage(lexer);
    else if (OTHERS.has(word) || hasItsNumbers(word, values)) yield { word, values };
    values = [];
  }
}

const hasItsNumbers = (word, values) =>
  Object.hasOwn(SIZES, word) && values.filter(Number.isFinite).length === SIZES[word];

// The data of a small image is among the instructions, and nothing says where it ends.
function skipImage(lexer) {
  let item = lexer.read();
  while (item !== undefined && !(item instanceof Word && item.word === "ID")) item = lexer.read();
  const { bytes } = lexer;
  for (let end = bytes.indexOf("EI", lexer.at + 1); end !== -1; end = bytes.indexOf("EI", end + 2)) {
    lexer.at = end + 2;
    const isApart = isSpace(bytes[end - 1]) && isSpace(bytes[end + 2]);
    if (isApart && bytes.subarray(end + 2, end + 12).every(isText)) return;
  }
  lexer.at = bytes.length;
}

const isSpace = (byte) => byte === undefined || byte === 10 || byte === 13 || byte === 32 || byte === 9 || byte === 0;
const isText = (byte) => isSpace(byte) || (byte > 32 && byte < 127);
