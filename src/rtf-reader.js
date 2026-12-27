import { checksum } from "./checksum.js";
import { Decoder } from "./encoding.js";
import { LIMITS, Unreadable } from "./limits.js";
import { formChoice } from "./old-forms.js";
import { isPageField, isPageNumber, PAGE_NUMBER } from "./page-numbers.js";
import { Styles } from "./rtf-styles.js";
import { Text } from "./rtf-text.js";

// What `\ansicpg` and `\fcharset` say about the bytes of the text.
const CODE_PAGES = {
  866: "ibm866",
  874: "windows-874",
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
  10000: "macintosh",
  65001: "utf-8",
};
const CHARSETS = {
  0: 1252,
  77: 10000,
  128: 932,
  129: 949,
  134: 936,
  136: 950,
  161: 1253,
  162: 1254,
  163: 1258,
  177: 1255,
  178: 1256,
  186: 1257,
  204: 1251,
  222: 874,
  238: 1250,
};
const MACINTOSH = 10000;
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
  `fonttbl colortbl stylesheet info filetbl listtable listoverridetable revtbl rsidtbl generator pict objdata shprslt
  nonshppict nonesttables sn sv sp pntxta pntxtb ftnsep ftnsepc ftncn aftnsep aftnsepc aftncn xe tc rxe txe comment
  template bkmkstart bkmkend private pgdsctbl themedata colorschememapping latentstyles datastore xmlnstbl mmathPr
  mmathPict`.split(/\s+/),
);
const KEPT = new Set(["shpinst", "do", "ud", "shppict", "nesttableprops", "moMath", "moMathPara"]);

const PAGE_PART = /^(header|footer)[lrf]?$/;
const PAGE_PARTS = { header: "Header", footer: "Footer" };
// These two have nothing to show inside a group that is skipped.
const ONLY_IF_SHOWN = new Set(["pict", "formfield"]);
export const PROPERTIES = {
  title: "Title",
  subject: "Subject",
  author: "Author",
  manager: "Manager",
  company: "Company",
  category: "Category",
  keywords: "Keywords",
  doccomm: "Description",
};

// Where the text of a group goes if it is not part of the document, by its key. The other keys are properties.
const KEPT_TEXTS = {
  instruction: ({ field }, text) => {
    field.instruction += text;
  },
  label: ({ label }, text) => {
    label.text += text;
  },
  entry: ({ form }, text) => {
    form.entries[form.entries.length - 1] += text;
  },
  style: ({ style }, text) => {
    style.name += text;
  },
};

const CONTROL = /([a-z]+)(-?\d+)? ?/iy;
const PLAIN = /[^\\{}\r\n]+/y;
const IMAGE_TYPE = /^(?:(png|jpeg|emf)blip|(wmetafile|wbitmap)|(macpict)|(dibitmap))$/;
// HYPERLINK "https://example.com" \l "place"
const LINK = /^\s*HYPERLINK\s+(?:"([^"]*)"|([^\s\\]+))?\s*(?:\\l\s+"([^"]*)")?/i;

// Follows the groups and words of the file, to put each text in its place.
export class Reader {
  body = new Text();
  pageParts = new Map();
  properties = {};
  #bytes;
  #source;
  #codePage = 1252;
  #defaultFont;
  #fonts = new Map();
  #styles = new Styles();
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
    // The state of each group that is open, after the one of the file.
    const states = [{ text: this.body, skipped: false, unicodeSkip: 1 }];
    let at = 0;
    while (at < this.#source.length) {
      const character = this.#source[at];
      if (character === "{") {
        this.#openGroup(states);
        at++;
      } else if (character === "}") {
        this.#closeGroup(states);
        at++;
        // What comes after the end is not part of the document.
        if (states.length <= 1) break;
      } else if (character === "\\") at = this.#control(at + 1, states.at(-1));
      else at = this.#plain(at, states.at(-1));
    }
    this.#flush(states.at(-1));
    this.body.end();
  }

  #openGroup(states) {
    const outer = states.at(-1);
    this.#endPiece(outer);
    if (states.length > LIMITS.depth) throw new Unreadable("it has too many groups inside others");
    states.push({ ...outer, isNew: true, onEnd: undefined, image: undefined });
  }

  #closeGroup(states) {
    const state = states.pop();
    this.#endPiece(state);
    state.onEnd?.();
  }

  // Reads the text until the next sign, and returns where it ends. The ends of the lines are not part of it.
  #plain(at, state) {
    PLAIN.lastIndex = at;
    const text = PLAIN.exec(this.#source)?.[0];
    if (text === undefined) return at + 1;
    this.#addPlain(text, state);
    state.isNew = false;
    return at + text.length;
  }

  #endPiece(state) {
    this.#flush(state);
    this.#toSkip = 0;
  }

  // Reads what comes after a backslash, and returns where it ends.
  #control(at, state) {
    CONTROL.lastIndex = at;
    const match = CONTROL.exec(this.#source);
    if (match) return this.#controlWord(match[1], match[2] === undefined ? undefined : Number(match[2]), state);
    if (this.#source[at] === "'") {
      const byte = Number.parseInt(this.#source.slice(at + 1, at + 3), 16);
      if (this.#toSkip > 0) this.#toSkip--;
      else if (!Number.isNaN(byte)) this.#addByte(byte, state);
      state.isNew = false;
      return at + 3;
    }
    if (this.#source[at] === "*") state.isOptional = state.isNew;
    else {
      if (this.#toSkip > 0) this.#toSkip--;
      else this.#controlSymbol(this.#source[at], state);
      state.isNew = false;
    }
    return at + 1;
  }

  // It has just been read, so its data, which only "bin" has, starts where CONTROL ended.
  #controlWord(word, value, state) {
    const start = CONTROL.lastIndex;
    const isBinary = word === "bin";
    const end = isBinary ? start + Math.max(0, value ?? 0) : start;
    if (this.#toSkip > 0 && word !== "u" && word !== "uc") {
      this.#toSkip--;
      return end;
    }
    this.#flush(state);
    this.#word(word, value, state, isBinary ? this.#bytes.subarray(start, end) : undefined);
    state.isNew = false;
    return end;
  }

  #controlSymbol(symbol, state) {
    this.#flush(state);
    if (symbol === "~") this.#add("\u00a0", state);
    else if (symbol === "_") this.#add("\u2011", state);
    else if (symbol === "\n" || symbol === "\r") this.#word("par", undefined, state);
    else if (symbol === "\\" || symbol === "{" || symbol === "}") this.#add(symbol, state);
  }

  #word(word, value, state, data) {
    if (state.isNew) {
      const { isOptional } = state;
      state.isOptional = false;
      if (this.#startGroup(word, state, isOptional)) return;
    }
    // Almost all the words are about formats that do not show.
    if (!Reader.#known.has(word) && !state.image) return;
    if (Object.hasOwn(Reader.#settings, word)) Reader.#settings[word](this, value, state, data);
    else if (state.image) state.image.type = imageType(word) ?? state.image.type;
    else if (!state.skipped) this.#shownWord(word, value, state);
  }

  #shownWord(word, value, state) {
    if (Object.hasOwn(CHARACTERS, word)) this.#add(CHARACTERS[word], state);
    else if (!state.key && Object.hasOwn(Reader.#words, word)) Reader.#words[word](this, value, state);
  }

  // What says how to read the text counts everywhere, also where there is nothing to show.
  static #settings = {
    f: (reader, value, state) => {
      state.font = value;
    },
    deff: (reader, value, state) => {
      reader.#defaultFont = value;
      state.font = value;
    },
    fcharset: (reader, value, state) => {
      if (state.isFontTable) reader.#fonts.set(state.font, CHARSETS[value]);
    },
    cpg: (reader, value, state) => {
      if (state.isFontTable && value > 0) reader.#fonts.set(state.font, value);
    },
    ansicpg: (reader, value) => {
      if (value > 0) reader.#codePage = value;
    },
    mac: (reader) => {
      reader.#codePage = MACINTOSH;
    },
    uc: (reader, value = 1, state) => {
      state.unicodeSkip = Math.max(0, value);
    },
    u: (reader, value = 0, state) => {
      reader.#add(String.fromCharCode(value), state);
      reader.#toSkip = state.unicodeSkip;
    },
    bin: (reader, value, state, data) => state.image?.binary.push(data),
    s: (reader, value, state) => {
      if (state.isStylesheet) reader.#startStyle(value, state);
      else if (!state.skipped) state.text.heading = reader.#styles.headingOf(value);
    },
    fftype: (reader, value, state) => {
      if (state.form) state.form.kind = value;
    },
    ffres: (reader, value, state) => {
      if (state.form) state.form.chosen = value;
    },
    ffdefres: (reader, value, state) => {
      if (state.form) state.form.usual = value;
    },
    sbasedon: (reader, value, state) => {
      if (state.style) state.style.parent = value;
    },
  };

  static #words = {
    plain: (reader, value, state) => {
      state.font = reader.#defaultFont;
      state.change = "";
    },
    deleted: (reader, value, state) => {
      state.change = value === 0 ? "" : "-";
    },
    revised: (reader, value, state) => {
      state.change = value === 0 ? "" : "+";
    },
    pard: (reader, value, state) => {
      reader.#inTable = false;
      state.text.level = 0;
      state.text.heading = 0;
      // LibreOffice writes the break of a page before the paragraph that starts it.
      state.text.isContinued = false;
    },
    ilvl: (reader, value = 0, state) => {
      state.text.level = Math.min(Math.max(value, 0), 8);
    },
    intbl: (reader) => {
      reader.#inTable = true;
    },
    itap: (reader, value) => {
      reader.#inTable = value !== 0;
    },
    ftnalt: (reader, value, state) => {
      state.text.isEndnote = true;
    },
    par: (reader, value, state) => reader.#endLine(state),
    sect: (reader, value, state) => reader.#endLine(state),
    line: (reader, value, state) => reader.#add("\n", state),
    page: (reader, value, state) => reader.#add("\n", state),
    column: (reader, value, state) => reader.#add("\n", state),
    cell: (reader, value, state) => state.text.endCell(),
    nestcell: (reader, value, state) => state.text.endLine(true),
    row: (reader, value, state) => state.text.endRow(),
  };

  static #known = new Set([Reader.#settings, CHARACTERS, Reader.#words].flatMap(Object.keys));

  #endLine({ text, change }) {
    // A new mark cuts a paragraph in two, and without its mark one joins the next, even if all the words stay.
    if (change) text.line += mark("¶", change);
    text.endLine(this.#inTable && text === this.body);
  }

  // Says if the group is of a kind with its own place, or with nothing to show.
  #startGroup(word, state, isOptional) {
    if (word === "ffl" && state.form) {
      state.skipped = false;
      state.key = "entry";
      state.form.entries.push("");
      return true;
    }
    if (state.skipped && !(state.isInfo || word === "ud")) return false;
    if (word === "fonttbl") state.isFontTable = true;
    if (word === "stylesheet") state.isStylesheet = true;
    if (word === "info") state.isInfo = true;
    const hasProperties = state.isInfo || word === "company" || word === "category";
    if (hasProperties && Object.hasOwn(PROPERTIES, word)) {
      state.skipped = false;
      state.key = word;
      this.properties[word] = "";
      return true;
    }
    // The same text twice, and only the second one, inside "ud", is in Unicode.
    if (word === "upr") {
      state.isBeforeUnicode = !state.skipped;
      state.skipped = true;
      return true;
    }
    if (word === "ud" && state.isBeforeUnicode) {
      state.skipped = false;
      return true;
    }
    return this.#startPlace(word, state, isOptional);
  }

  #startPlace(word, state, isOptional) {
    const start = Reader.#startOf(word, state);
    if (start) start(this, state);
    else if (PAGE_PART.test(word)) this.#startPagePart(PAGE_PARTS[word.slice(0, 6)], state);
    else if (SKIPPED.has(word) || /^m\w+Pr$/.test(word) || (isOptional && !KEPT.has(word))) state.skipped = true;
    else return false;
    return true;
  }

  static #startOf(word, state) {
    if (state.skipped && ONLY_IF_SHOWN.has(word)) return undefined;
    if (state.field && Object.hasOwn(Reader.#fieldPlaces, word)) return Reader.#fieldPlaces[word];
    return Object.hasOwn(Reader.#places, word) ? Reader.#places[word] : undefined;
  }

  static #places = {
    pict: (reader, state) => reader.#startImage(state),
    listtext: (reader, state) => reader.#startLabel(state),
    pntext: (reader, state) => reader.#startLabel(state),
    footnote: (reader, state) => reader.#startNote("footnote", state),
    annotation: (reader, state) => reader.#startNote("comment", state),
    shptxt: (reader, state) => reader.#startBox(state),
    dptxbxtext: (reader, state) => reader.#startBox(state),
    field: (reader, state) => {
      state.field = { instruction: "" };
    },
  };

  // The ones that only mean something inside a field.
  static #fieldPlaces = {
    fldinst: (reader, state) => {
      state.key = "instruction";
    },
    formfield: (reader, state) => reader.#startForm(state),
    fldrslt: (reader, state) => reader.#startResult(state),
  };

  // In the list of styles, where the text of each one is its name.
  #startStyle(number, state) {
    state.skipped = false;
    state.key = "style";
    state.style = this.#styles.add(number);
  }

  // The number or the bullet of a list. LibreOffice writes an empty one before each heading, which is not in a list.
  #startLabel(state) {
    const { text } = state;
    const label = { text: "" };
    state.key = "label";
    state.label = label;
    state.onEnd = () => {
      text.isItem = label.text.trim() !== "";
    };
  }

  #startNote(kind, state) {
    const outer = state.text;
    const inTable = this.#inTable;
    state.text = new Text();
    state.onEnd = () => {
      const name = state.text.isEndnote ? "endnote" : kind;
      outer.line += `[${name}: ${state.text.end().join("<br>").trim()}]`;
      this.#inTable = inTable;
    };
  }

  #startImage(state) {
    state.skipped = true;
    state.image = { type: "image", hex: [], binary: [] };
    const { text, image } = state;
    state.onEnd = () => {
      const digits = image.hex.join("").replace(/\s+/g, "");
      const content = Buffer.concat([Buffer.from(digits, "hex"), ...image.binary]);
      text.line += `[${image.type} ${checksum(content)}]`;
    };
  }

  #startBox(state) {
    const { text } = state;
    state.text = new Text();
    state.onEnd = () => text.boxes.push(...state.text.end());
  }

  #startPagePart(title, state) {
    state.text = new Text();
    state.onEnd = () => this.#addPagePart(title, state.text.end());
  }

  #startForm(state) {
    const { text, change } = state;
    const form = { entries: [] };
    state.skipped = true;
    state.form = form;
    state.onEnd = () => {
      const choice = formChoice(form);
      if (choice) text.line += mark(choice, change);
    };
  }

  #startResult(state) {
    if (isPageField(state.field.instruction)) this.#startNumber(state);
    else this.#startLink(state);
  }

  #startNumber(state) {
    const { text } = state;
    const start = text.line.length;
    const count = text.lines.length;
    state.onEnd = () => {
      const isShort = text.lines.length === count && isPageNumber(text.line.slice(start));
      if (isShort) text.line = text.line.slice(0, start) + PAGE_NUMBER;
    };
  }

  #startLink(state) {
    const [, quoted, plain = "", place] = LINK.exec(state.field.instruction) ?? [];
    const address = `${quoted ?? plain}${place ? `#${place}` : ""}`;
    if (!address) return;
    const { text } = state;
    const start = text.line.length;
    const count = text.lines.length;
    state.onEnd = () => {
      if (text.lines.length === count)
        text.line = `${text.line.slice(0, start)}[${text.line.slice(start)}](${address})`;
      else text.line += `(${address})`;
    };
  }

  // The first page and the pairs of pages can have the same ones.
  #addPagePart(title, lines) {
    this.#inTable = false;
    const before = this.pageParts.get(title) ?? [];
    const isKnown = `\n${before.join("\n")}\n`.includes(`\n${lines.join("\n")}\n`);
    if (lines.length > 0 && !isKnown) this.pageParts.set(title, [...before, ...lines]);
  }

  #addPlain(text, state) {
    const skipped = Math.min(this.#toSkip, text.length);
    this.#toSkip -= skipped;
    if (state.image) state.image.hex.push(text);
    if (state.skipped) return;
    let rest = text.slice(skipped);
    // The second byte of a character can look like a letter.
    if (this.#isHalf && rest !== "") {
      this.#addByte(rest.charCodeAt(0), state);
      rest = rest.slice(1);
    }
    if (/[\x80-\xff]/.test(rest)) {
      for (let index = 0; index < rest.length; index++) this.#addByte(rest.charCodeAt(index), state);
    } else if (rest !== "") {
      this.#flush(state);
      this.#add(rest, state);
    }
  }

  #addByte(byte, state) {
    if (state.skipped) return;
    this.#pending.push(byte);
    this.#isHalf = !this.#isHalf && isFirstHalf(byte, this.#pageOf(state));
  }

  #pageOf({ font }) {
    return this.#fonts.get(font) ?? this.#codePage;
  }

  #flush(state) {
    if (this.#pending.length === 0) return;
    const page = this.#pageOf(state);
    const bytes = Buffer.from(this.#pending);
    this.#pending = [];
    this.#isHalf = false;
    this.#add(decoderOf(page).decode(bytes), state);
  }

  #add(text, state) {
    if (state.skipped || text === "\0") return;
    if (Object.hasOwn(KEPT_TEXTS, state.key)) KEPT_TEXTS[state.key](state, text);
    else if (state.key) this.properties[state.key] += text;
    else if (text === "\n") {
      state.text.breakLine(state.text.cells.length > 0 || (this.#inTable && state.text === this.body));
    } else state.text.line += text.trim() === "" ? text : mark(text, state.change);
  }
}

function mark(text, change) {
  if (change === "-") return `[-${text}-]`;
  return change === "+" ? `{+${text}+}` : text;
}

// If it is the first of the two bytes of a character. Shift JIS also has some letters of one byte there.
function isFirstHalf(byte, page) {
  const isAlone = page === 932 && byte >= 0xa0 && byte <= 0xdf;
  return TWO_BYTES.has(page) && byte > 0x80 && !isAlone;
}

function decoderOf(page) {
  try {
    return new Decoder(CODE_PAGES[page] ?? `windows-${page}`);
  } catch {
    return new Decoder("windows-1252");
  }
}

// What a word says about the format of an image, or undefined.
function imageType(word) {
  const [, name, windows, macintosh, bitmap] = IMAGE_TYPE.exec(word) ?? [];
  if (windows) return "wmf";
  if (macintosh) return "pict";
  return bitmap ? "bitmap" : name;
}
