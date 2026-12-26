import { Decoder } from "../src/encoding.js";
import { checksum } from "../src/image.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { section } from "../src/office.js";

// What `\ansicpg` and `\fcharset` say about the bytes of the text.
const CODE_PAGES = { 866: "ibm866", 874: "windows-874", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 10000: "macintosh", 65001: "utf-8" };
const CHARSETS = { 0: 1252, 77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
const TWO_BYTES = new Set([932, 936, 949, 950]);

const CHARACTERS = {
  tab: "\t",
  emdash: "—",
  endash: "–",
  emspace: "\u2003",
  enspace: "\u2002",
  qmspace: "\u2005",
  bullet: "•",
  lquote: "‘",
  rquote: "’",
  ldblquote: "“",
  rdblquote: "”",
  zwj: "\u200d",
  zwnj: "\u200c",
};

// Groups with something else than the text of the document. The ones after `\*` are skipped too, but not these.
const SKIPPED = new Set(
  `fonttbl colortbl stylesheet info filetbl listtable listoverridetable revtbl rsidtbl generator pict objdata shprslt nonshppict
  nonesttables sn sv sp pntxta pntxtb ftnsep ftnsepc ftncn aftnsep aftnsepc aftncn xe tc rxe txe comment template
  bkmkstart bkmkend private pgdsctbl themedata colorschememapping latentstyles datastore xmlnstbl mmathPr mmathPict`.split(/\s+/),
);
const KEPT = new Set(["shpinst", "do", "ud", "shppict", "nesttableprops", "moMath", "moMathPara"]);

const BOXES = new Set(["shptxt", "dptxbxtext"]);
const PAGE_PARTS = { header: "Header", footer: "Footer" };
const PROPERTIES = {
  title: "Title",
  subject: "Subject",
  author: "Author",
  manager: "Manager",
  company: "Company",
  category: "Category",
  keywords: "Keywords",
  doccomm: "Description",
};

const CONTROL = /([a-z]+)(-?\d+)? ?/iy;
const PLAIN = /[^\\{}\r\n]+/y;

export default {
  id: "rtf",
  title: "RTF",
  extensions: ["rtf"],

  matches: ({ bytes }) => bytes.toString("latin1", 0, 5) === "{\\rtf",

  *lines({ bytes }) {
    const reader = new Reader(bytes);
    reader.read();
    yield* reader.body.lines;
    for (const [title, lines] of reader.pageParts) yield* section(title, lines);
    yield* section("Properties", Object.entries(PROPERTIES).flatMap(([key, title]) => showProperty(title, reader.properties[key])));
  },
};

const showProperty = (title, value = "") => (value.trim() === "" ? [] : [`${title}: ${value.trim()}`]);

// Text that goes to its own place: the document, a note, a text box or a header.
class Text {
  lines = [];
  line = "";
  // The lines of the cell that is being read, and the cells of its row.
  cell = [];
  cells = [];
  boxes = [];
  isItem = false;
  level = 0;

  endLine(inTable) {
    const line = `${this.isItem ? `${"  ".repeat(this.level)}- ` : ""}${this.line.replace(/\+}{\+|-\]\[-/g, "").trimEnd()}`;
    if (inTable) this.cell.push(line);
    else {
      this.endRow();
      this.lines.push(line, ...this.boxes);
      this.boxes = [];
    }
    this.line = "";
    this.isItem = false;
  }

  endCell() {
    if (this.line !== "" || this.isItem) this.endLine(true);
    this.cells.push(this.cell.join("<br>"));
    this.cell = [];
  }

  endRow() {
    if (this.cell.length > 0) this.endCell();
    if (this.cells.length === 0) return;
    this.lines.push(`| ${this.cells.join(" | ")} |`, ...this.boxes);
    this.cells = [];
    this.boxes = [];
  }

  end() {
    if (this.line !== "" || this.isItem) this.endLine(this.cells.length > 0);
    this.endRow();
    this.lines.push(...this.boxes);
    while (this.lines.at(-1) === "") this.lines.pop();
    return this.lines;
  }
}

class Reader {
  body = new Text();
  pageParts = new Map();
  properties = {};
  #bytes;
  #source;
  #codePage = 1252;
  #defaultFont;
  #fonts = new Map();
  // Bytes of text that are not decoded yet, because a character can have two.
  #pending = [];
  #isHalf = false;
  #toSkip = 0;
  #inTable = false;

  constructor(bytes) {
    this.#bytes = bytes;
    this.#source = bytes.toString("latin1");
  }

  read() {
    const source = this.#source;
    let state = { text: this.body, skipped: false, unicodeSkip: 1 };
    const open = [];
    let at = 0;

    while (at < source.length) {
      const character = source[at];
      if (character === "{") {
        this.#flush(state);
        this.#toSkip = 0;
        open.push(state);
        if (open.length > LIMITS.depth) throw new Unreadable("it has too many groups inside others");
        state = { ...state, isNew: true, onEnd: undefined, image: undefined };
        at++;
      } else if (character === "}") {
        this.#flush(state);
        this.#toSkip = 0;
        state.onEnd?.();
        state = open.pop();
        at++;
        // What comes after the end is not part of the document.
        if (open.length === 0) break;
      } else if (character === "\r" || character === "\n") at++;
      else if (character !== "\\") {
        PLAIN.lastIndex = at;
        const text = PLAIN.exec(source)[0];
        this.#addPlain(text, state);
        state.isNew = false;
        at += text.length;
      } else at = this.#control(at + 1, state);
    }
    this.#flush(state);
    this.body.end();
  }

  // Reads what comes after a backslash, and returns where it ends.
  #control(at, state) {
    const source = this.#source;
    CONTROL.lastIndex = at;
    const match = CONTROL.exec(source);
    if (match) {
      const [, word, number] = match;
      const value = number === undefined ? undefined : Number(number);
      let end = CONTROL.lastIndex;
      if (word === "bin") end += Math.max(0, value ?? 0);
      if (this.#toSkip > 0 && word !== "u" && word !== "uc") {
        this.#toSkip--;
        return end;
      }
      this.#flush(state);
      this.#word(word, value, state, CONTROL.lastIndex, end);
      state.isNew = false;
      return end;
    }

    const symbol = source[at];
    if (symbol === "'") {
      const byte = Number.parseInt(source.slice(at + 1, at + 3), 16);
      if (this.#toSkip > 0) this.#toSkip--;
      else if (!Number.isNaN(byte)) this.#addByte(byte, state);
      state.isNew = false;
      return at + 3;
    }
    if (symbol === "*") {
      state.isOptional = state.isNew;
      return at + 1;
    }
    if (this.#toSkip > 0) this.#toSkip--;
    else {
      this.#flush(state);
      if (symbol === "~") this.#add("\u00a0", state);
      else if (symbol === "_") this.#add("\u2011", state);
      else if (symbol === "\n" || symbol === "\r") this.#word("par", undefined, state);
      else if (symbol === "\\" || symbol === "{" || symbol === "}") this.#add(symbol, state);
    }
    state.isNew = false;
    return at + 1;
  }

  #word(word, value, state, start, end) {
    if (state.isNew) {
      const { isOptional } = state;
      state.isOptional = false;
      if (this.#startGroup(word, state, isOptional)) return;
    }
    if (word === "f" || word === "deff") {
      if (word === "deff") this.#defaultFont = value;
      state.font = value;
    } else if (word === "fcharset" && state.isFontTable) this.#fonts.set(state.font, CHARSETS[value]);
    else if (word === "cpg" && state.isFontTable && value > 0) this.#fonts.set(state.font, value);
    else if (word === "ansicpg" && value > 0) this.#codePage = value;
    else if (word === "mac") this.#codePage = 10000;
    else if (word === "uc") state.unicodeSkip = Math.max(0, value ?? 1);
    else if (word === "u") {
      this.#add(String.fromCharCode(value ?? 0), state);
      this.#toSkip = state.unicodeSkip;
    } else if (word === "bin") state.image?.binary.push(this.#bytes.subarray(start, end));
    else if (state.image) {
      const type = /^(?:(png|jpeg|emf)blip|(wmetafile)|(macpict)|([dw]ibitmap))$/.exec(word);
      if (type) state.image.type = type[1] ?? { w: "wmf", m: "pict" }[word[0]] ?? "bitmap";
    } else if (state.skipped || state.key) return;
    else if (word === "plain") {
      state.font = this.#defaultFont;
      state.change = "";
    } else if (word === "deleted") state.change = value === 0 ? "" : "-";
    else if (word === "revised") state.change = value === 0 ? "" : "+";
    else if (word === "pard") {
      this.#inTable = false;
      state.text.level = 0;
    } else if (word === "ilvl") state.text.level = Math.min(Math.max(value ?? 0, 0), 8);
    else if (word === "intbl") this.#inTable = true;
    else if (word === "itap") this.#inTable = value !== 0;
    else if (Object.hasOwn(CHARACTERS, word)) this.#add(CHARACTERS[word], state);
    else if (word === "par" || word === "sect") state.text.endLine(this.#inTable && state.text === this.body);
    else if (word === "line" || word === "page" || word === "column") this.#add("\n", state);
    else if (word === "cell" || word === "nestcell") {
      if (word === "cell") state.text.endCell();
      else state.text.endLine(true);
    } else if (word === "row") state.text.endRow();
  }

  // Says if the group is of a kind with its own place, or with nothing to show.
  #startGroup(word, state, isOptional) {
    if (state.skipped && !(state.isInfo || word === "ud")) return false;
    if (word === "fonttbl") state.isFontTable = true;
    if (word === "info") state.isInfo = true;
    if (state.isInfo || word === "company" || word === "category") {
      if (Object.hasOwn(PROPERTIES, word)) {
        state.skipped = false;
        state.key = word;
        this.properties[word] = "";
        return true;
      }
    }
    if (word === "pict" && !state.skipped) this.#startImage(state);
    else if (word === "upr") state.skipped = !(state.beforeUpr = !state.skipped);
    else if (word === "ud" && state.beforeUpr) state.skipped = false;
    else if (SKIPPED.has(word) || /^m\w+Pr$/.test(word)) state.skipped = true;
    else if (word === "listtext" || word === "pntext") {
      state.text.isItem = true;
      state.skipped = true;
    } else if (word === "footnote" || word === "annotation") this.#startNote(word === "footnote" ? "footnote" : "comment", state);
    else if (BOXES.has(word)) {
      const { text } = state;
      state.text = new Text();
      state.onEnd = () => text.boxes.push(...state.text.end());
    } else if (/^(header|footer)[lrf]?$/.test(word)) {
      state.text = new Text();
      state.onEnd = () => this.#addPagePart(PAGE_PARTS[word.slice(0, 6)], state.text.end());
    } else if (word === "field") state.field = { instruction: "" };
    else if (word === "fldinst" && state.field) state.key = "instruction";
    else if (word === "fldrslt" && state.field) this.#startLink(state);
    else if (isOptional && !KEPT.has(word)) state.skipped = true;
    else return false;
    return true;
  }

  #startNote(kind, state) {
    const [outer, inTable] = [state.text, this.#inTable];
    state.text = new Text();
    state.onEnd = () => {
      outer.line += `[${kind}: ${state.text.end().join("<br>").trim()}]`;
      this.#inTable = inTable;
    };
  }

  #startImage(state) {
    state.skipped = true;
    state.image = { type: "image", hex: [], binary: [] };
    const { text, image } = state;
    state.onEnd = () => {
      const content = Buffer.concat([Buffer.from(image.hex.join("").replace(/\s+/g, ""), "hex"), ...image.binary]);
      text.line += `[${image.type} ${checksum(content)}]`;
    };
  }

  #startLink(state) {
    const target = /^\s*HYPERLINK\s+(?:"([^"]*)"|([^\s\\]+))?\s*(?:\\l\s+"([^"]*)")?/i.exec(state.field.instruction);
    const address = target && `${target[1] ?? target[2] ?? ""}${target[3] ? `#${target[3]}` : ""}`;
    if (!address) return;
    const { text } = state;
    const start = text.line.length;
    const count = text.lines.length;
    state.onEnd = () => {
      if (text.lines.length === count) text.line = `${text.line.slice(0, start)}[${text.line.slice(start)}](${address})`;
      else text.line += `(${address})`;
    };
  }

  // The first page and the pairs of pages can have the same ones.
  #addPagePart(title, lines) {
    this.#inTable = false;
    const before = this.pageParts.get(title) ?? [];
    if (lines.length > 0 && !`\n${before.join("\n")}\n`.includes(`\n${lines.join("\n")}\n`)) this.pageParts.set(title, [...before, ...lines]);
  }

  #addPlain(text, state) {
    let from = 0;
    if (this.#toSkip > 0) {
      from = Math.min(this.#toSkip, text.length);
      this.#toSkip -= from;
    }
    if (state.image) state.image.hex.push(text);
    if (state.skipped) return;
    // The second byte of a character can look like a letter.
    if (this.#isHalf && from < text.length) this.#addByte(text.charCodeAt(from++), state);
    const rest = text.slice(from);
    if (/[\x80-\xff]/.test(rest)) for (let index = 0; index < rest.length; index++) this.#addByte(rest.charCodeAt(index), state);
    else if (rest !== "") {
      this.#flush(state);
      this.#add(rest, state);
    }
  }

  #addByte(byte, state) {
    if (state.skipped) return;
    const page = this.#pageOf(state);
    this.#pending.push(byte);
    this.#isHalf = !this.#isHalf && TWO_BYTES.has(page) && byte > 0x80 && !(page === 932 && byte >= 0xa0 && byte <= 0xdf);
  }

  #pageOf = ({ font }) => this.#fonts.get(font) ?? this.#codePage;

  #flush(state) {
    if (this.#pending.length === 0) return;
    const page = this.#pageOf(state);
    const bytes = Buffer.from(this.#pending);
    this.#pending = [];
    this.#isHalf = false;
    let decoder;
    try {
      decoder = new Decoder(CODE_PAGES[page] ?? `windows-${page}`);
    } catch {
      decoder = new Decoder("windows-1252");
    }
    this.#add(decoder.decode(bytes), state);
  }

  #add(text, state) {
    if (state.skipped || text === "\0") return;
    if (state.key === "instruction") state.field.instruction += text;
    else if (state.key) this.properties[state.key] += text;
    else if (text === "\n") {
      const { isItem } = state.text;
      state.text.endLine(state.text.cells.length > 0 || (this.#inTable && state.text === this.body));
      if (isItem) state.text.line = "  ";
    } else state.text.line += state.change && text.trim() !== "" ? mark(text, state.change) : text;
  }
}

const mark = (text, change) => (change === "-" ? `[-${text}-]` : `{+${text}+}`);
