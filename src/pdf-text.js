import { LIMITS } from "./limits.js";
import { readFont, UNKNOWN } from "./pdf-fonts.js";
import { isDamage, Lexer, Name, Stream, Text, tooMuchText, Word } from "./pdf-objects.js";

// Six numbers that say how something is moved, turned and scaled.
const STILL = [1, 0, 0, 1, 0, 0];
const combine = (a, b) => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const moved = (x, y, matrix) => combine([1, 0, 0, 1, x, y], matrix);

// What the bytes of a title or a comment mean where they are not Latin-1.
const OWN_LETTERS = new Map([
  ...[..."\u02d8\u02c7\u02c6\u02d9\u02dd\u02db\u02da\u02dc"].map((letter, index) => [0x18 + index, letter]),
  ...[..."•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž"].map((letter, index) => [0x80 + index, letter]),
  [0xa0, "€"],
]);

// The text of a title, a comment or the value of a field, which is not in the encoding of any font.
export function plainText(value) {
  if (!(value instanceof Text)) return "";
  const { bytes } = value;
  const start = bytes.toString("latin1", 0, 3);
  if (start === "\xef\xbb\xbf") return bytes.toString("utf8", 3);
  if (start.startsWith("\xff\xfe")) return bytes.toString("utf16le", 2);
  if (start.startsWith("\xfe\xff")) {
    const letters = Buffer.from(bytes.subarray(2, bytes.length & ~1)).swap16().toString("utf16le");
    // It can say its language between two of these.
    return letters.replace(/\x1b[^\x1b]*\x1b/g, "");
  }
  return Array.from(bytes, (byte) => OWN_LETTERS.get(byte) ?? String.fromCharCode(byte)).join("");
}

// Follows the instructions that draw a page, to get its text and images.
export class PageReader {
  #pdf;
  #fonts = new Map();
  // Drawings that are being read, because one could be inside itself.
  #open = new Set();
  // The instructions of drawings that are in several places, such as a logo on every page. Undefined after the first one.
  #repeated = new Map();
  #text;
  #end;
  #images;

  constructor(pdf) {
    this.#pdf = pdf;
  }

  // Returns the lines of text, its images, the size of its instructions, and how many letters nobody can know.
  read({ page, resources }) {
    this.#text = "";
    this.#end = undefined;
    this.#images = new Set();
    let isDamaged = false;
    const contents = this.#pdf.find(page, "Contents");
    const parts = [];
    for (const stream of Array.isArray(contents) ? this.#pdf.list(contents) : [contents]) {
      if (!(stream instanceof Stream)) continue;
      try {
        // An instruction can not go on in the next part.
        parts.push(this.#pdf.unpack(stream) ?? Buffer.alloc(0), Buffer.from("\n"));
      } catch (error) {
        if (!isDamage(error)) throw error;
        isDamaged = true;
      }
    }
    const content = Buffer.concat(parts);
    this.#draw(instructionsOf(content), resources, { matrix: STILL, size: 1, char: 0, word: 0, scale: 1, rise: 0, leading: 0 }, 0);
    const lines = this.#text.split("\n").map((line) => line.trimEnd());
    return {
      lines: lines.filter(Boolean),
      images: [...this.#images],
      content,
      unknown: this.#text.split(UNKNOWN).length - 1,
      isDamaged,
    };
  }

  #fontOf(dict) {
    if (!(dict instanceof Map)) return undefined;
    if (!this.#fonts.has(dict)) this.#fonts.set(dict, readFont(this.#pdf, dict));
    return this.#fonts.get(dict);
  }

  #draw(instructions, resources, start, depth) {
    const pdf = this.#pdf;
    let state = { ...start };
    const saved = [];
    // Where the next letter goes, and where its line starts.
    let [place, line] = [STILL, STILL];
    const marks = [];

    const go = (matrix) => {
      place = matrix;
      line = matrix;
    };
    const nextLine = (x, y) => go(moved(x, y, line));
    const advance = (length) => {
      place = state.font?.isVertical ? moved(0, length, place) : moved(length * state.scale, 0, place);
    };
    const show = (value) => {
      if (!(value instanceof Text) || !state.font) return;
      const { font, size, char, word, scale, rise } = state;
      for (const { text, width, isSpace } of font.codes(value.bytes)) {
        const where = combine([size * scale, 0, 0, size, 0, rise], combine(place, state.matrix));
        // Some parts say which text they are, in place of the one of their letters.
        const mark = marks.find(({ actual }) => actual !== undefined);
        this.#add(mark ? mark.actual : text, where, width, font.isVertical);
        if (mark) mark.actual = "";
        advance(font.isVertical ? -size - char : width * size + char + (isSpace ? word : 0));
      }
    };
    const setFont = (dict, size) => {
      state.font = this.#fontOf(dict);
      state.size = size;
    };

    const actions = {
      q: () => {
        if (saved.length < LIMITS.depth) saved.push({ ...state });
      },
      Q: () => {
        state = saved.pop() ?? state;
      },
      cm: (...matrix) => {
        state.matrix = combine(matrix, state.matrix);
      },
      BT: () => go(STILL),
      Tf: (name, size) => setFont(pdf.find(resources, "Font", name?.name), size),
      gs: (name) => {
        const font = pdf.find(resources, "ExtGState", name?.name, "Font");
        if (Array.isArray(font)) setFont(pdf.get(font[0]), pdf.get(font[1]));
      },
      Tc: (value) => (state.char = value),
      Tw: (value) => (state.word = value),
      Tz: (value) => (state.scale = value / 100),
      TL: (value) => (state.leading = value),
      Ts: (value) => (state.rise = value),
      Td: nextLine,
      TD: (x, y) => {
        state.leading = -y;
        nextLine(x, y);
      },
      Tm: (...matrix) => go(matrix),
      "T*": () => nextLine(0, -state.leading),
      Tj: show,
      TJ: (items) => {
        for (const item of Array.isArray(items) ? items : []) {
          if (typeof item === "number") advance((-item / 1000) * state.size);
          else show(item);
        }
      },
      "'": (value) => {
        nextLine(0, -state.leading);
        show(value);
      },
      '"': (word, char, value) => {
        Object.assign(state, { word, char });
        nextLine(0, -state.leading);
        show(value);
      },
      BMC: () => marks.push({}),
      BDC: (_, value) => {
        const dict = value instanceof Name ? pdf.find(resources, "Properties", value.name) : value;
        const actual = pdf.find(dict, "ActualText");
        marks.push(actual instanceof Text ? { actual: plainText(actual) } : {});
      },
      EMC: () => marks.pop(),
      Do: (name) => {
        const item = pdf.find(resources, "XObject", name?.name);
        if (!(item instanceof Stream)) return;
        const kind = pdf.find(item, "Subtype")?.name;
        if (kind === "Image") this.#images.add(item);
        if (kind !== "Form" || this.#open.has(item) || depth > 20) return;
        this.#open.add(item);
        const own = pdf.list(item, "Matrix");
        const matrix = own.length === 6 ? combine(own, state.matrix) : state.matrix;
        this.#draw(this.#instructionsOfForm(item), pdf.find(item, "Resources") ?? resources, { ...state, matrix }, depth + 1);
        this.#open.delete(item);
      },
    };
    for (const { word, values } of instructions) actions[word](...values);
  }

  #instructionsOfForm(stream) {
    const known = this.#repeated.get(stream);
    if (known) return known;
    let content = Buffer.alloc(0);
    try {
      content = this.#pdf.unpack(stream) ?? content;
    } catch (error) {
      if (!isDamage(error)) throw error;
    }
    const isFirst = !this.#repeated.has(stream);
    const instructions = isFirst ? instructionsOf(content) : [...instructionsOf(content)];
    this.#repeated.set(stream, isFirst ? undefined : instructions);
    return instructions;
  }

  // Letters go in the order of the file. Where they are says if there is a space or a new line before them.
  #add(text, where, width, isVertical) {
    const across = Math.hypot(where[0], where[1]) || 1;
    const size = Math.hypot(where[2], where[3]) || 1;
    const [x, y] = [where[0] / across, where[1] / across];
    if (this.#text.length > LIMITS.outputLength) throw tooMuchText();
    const last = this.#end;
    if (last && text) {
      const [right, up] = [where[4] - last.x, where[5] - last.y];
      const along = last.direction[0] * right + last.direction[1] * up;
      const away = Math.abs(last.direction[0] * up - last.direction[1] * right);
      const half = Math.min(last.size, size) / 2;
      const isTurned = x * last.direction[0] + y * last.direction[1] < 0.95;
      if (isVertical ? Math.abs(right) > half : isTurned || away > half || along < -half) this.#text += "\n";
      else if (!isVertical && along > half * 0.3 && !/\s$/.test(this.#text) && !/^\s/.test(text)) this.#text += " ";
    }
    // Codes that are not letters are what some programs write for the ones that they do not know.
    this.#text += text
      .replaceAll("\0", "")
      .replace(/[\t\n\r]/g, " ")
      .replace(/[\x01-\x1f\x7f-\x9f\ufffe\uffff]/g, UNKNOWN)
      // Some fonts have one shape for "fi", but it is two letters.
      .replace(/[\ufb00-\ufb06]/g, (letters) => letters.normalize("NFKC"));
    this.#end = { x: where[4] + where[0] * width, y: where[5] + where[1] * width, size, direction: [x, y] };
  }
}

// How many numbers these instructions need. Damaged ones can have others.
const SIZES = { cm: 6, Tm: 6, Td: 2, TD: 2, Tf: 1, Tc: 1, Tw: 1, Tz: 1, TL: 1, Ts: 1 };
// The rest that matter for text and images. Most of the ones in a drawing are lines and colors.
const OTHERS = new Set(["q", "Q", "BT", "gs", "T*", "Tj", "TJ", "'", '"', "BMC", "BDC", "EMC", "Do"]);

function* instructionsOf(content) {
  const lexer = new Lexer(content);
  let values = [];
  for (let item = lexer.read(); item !== undefined; item = lexer.read()) {
    if (!(item instanceof Word)) {
      values.push(item);
      continue;
    }
    const { word } = item;
    if (word === "BI") skipImage(lexer);
    else if (OTHERS.has(word) || (Object.hasOwn(SIZES, word) && values.filter(Number.isFinite).length === SIZES[word])) yield { word, values };
    values = [];
  }
}

// The data of a small image is among the instructions, and nothing says where it ends.
function skipImage(lexer) {
  for (let item = lexer.read(); item !== undefined; item = lexer.read()) if (item instanceof Word && item.word === "ID") break;
  const { bytes } = lexer;
  const isSpace = (byte) => byte === undefined || byte === 10 || byte === 13 || byte === 32 || byte === 9 || byte === 0;
  const isText = (byte) => isSpace(byte) || (byte > 32 && byte < 127);
  for (let end = bytes.indexOf("EI", lexer.at + 1); end !== -1; end = bytes.indexOf("EI", end + 2)) {
    lexer.at = end + 2;
    if (isSpace(bytes[end - 1]) && isSpace(bytes[end + 2]) && bytes.subarray(end + 2, end + 12).every(isText)) return;
  }
  lexer.at = bytes.length;
}
