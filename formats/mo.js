import { Decoder } from "../src/encoding.js";
import { Unreadable } from "../src/limits.js";

const MAGIC = 0x950412de;
const ESCAPES = {
  "\n": "\\n",
  "\t": "\\t",
  "\r": "\\r",
  "\b": "\\b",
  "\f": "\\f",
  "\v": "\\v",
  "\x07": "\\a",
  '"': '\\"',
  "\\": "\\\\",
};

export default {
  id: "mo",
  title: "gettext MO",
  extensions: ["mo", "gmo"],

  matches: ({ bytes }) => bytes.length >= 28 && (bytes.readUInt32LE(0) === MAGIC || bytes.readUInt32BE(0) === MAGIC),

  // The same text as `msgunfmt --no-wrap --force-po`, which is what a .po file has without its comments.
  *lines({ bytes }) {
    const file = new MessagesFile(bytes);
    const messages = file.messages();
    const header = messages.find(({ id }) => id.length === 0)?.text.toString("latin1") ?? "";
    const decoder = decoderFor(/^content-type:.*charset=([\w.:-]+)/im.exec(header)?.[1] ?? "utf-8");
    let isFirst = true;
    for (const { id, text, isSpecial } of concat(messages, file.special())) {
      // Files without any translation have an empty one.
      if (id.length + text.length === 0) continue;
      if (!isFirst) yield "";
      isFirst = false;
      if (isSpecial) yield "#, c-format";
      const [context, name] = cut(id, 4);
      if (name) yield* entry("msgctxt", decoder.decode(context));
      const ids = decoder.decode(name ?? id).split("\0");
      yield* entry("msgid", ids[0]);
      const texts = decoder.decode(text);
      if (ids.length === 1) yield* entry("msgstr", texts);
      else {
        yield* entry("msgid_plural", ids[1]);
        for (const [index, plural] of texts.split("\0").entries()) yield* entry(`msgstr[${index}]`, plural);
      }
    }
  },
};

function* concat(...lists) {
  for (const list of lists) yield* list;
}

const END_OF_PIECES = 0xffffffff;

class MessagesFile {
  #bytes;
  #isLittle;

  constructor(bytes) {
    this.#bytes = bytes;
    this.#isLittle = bytes.readUInt32LE(0) === MAGIC;
    if (this.#number(4) >>> 16 > 1) {
      throw new Unreadable("it is from a version of gettext that unbinary does not know");
    }
  }

  #number(at) {
    if (at + 4 > this.#bytes.length) throw damaged();
    return this.#isLittle ? this.#bytes.readUInt32LE(at) : this.#bytes.readUInt32BE(at);
  }

  #part(from, size) {
    if (from + size > this.#bytes.length) throw damaged();
    return this.#bytes.subarray(from, from + size);
  }

  // Each text is in a list, with its size and its place.
  #text(at) {
    return this.#part(this.#number(at + 4), this.#number(at));
  }

  #checkLength(length) {
    if (length > this.#bytes.length / 4) throw damaged();
  }

  messages() {
    const count = this.#number(8);
    const ids = this.#number(12);
    const texts = this.#number(16);
    this.#checkLength(count);
    return Array.from({ length: count }, (_, index) => ({
      id: this.#text(ids + index * 8),
      text: this.#text(texts + index * 8),
    }));
  }

  // Messages with parts such as "PRIu64", whose text is other on each system. They go between "<" and ">".
  // They come one at a time, because all of them can point to the same long text, which would fill the memory.
  *special() {
    const minorVersion = this.#number(4) & 0xffff;
    if (minorVersion === 0) return;
    const partCount = this.#number(28);
    this.#checkLength(partCount);
    const parts = Array.from({ length: partCount }, (_, index) => this.#text(this.#number(32) + index * 8));
    const count = this.#number(36);
    this.#checkLength(count);
    for (let index = 0; index < count; index++) {
      const id = this.#number(this.#number(40) + index * 4);
      const text = this.#number(this.#number(44) + index * 4);
      yield { id: this.#join(id, parts), text: this.#join(text, parts), isSpecial: true };
    }
  }

  // After where a text starts, there is the size of each of its pieces and the number of the part that goes after it.
  #join(at, parts) {
    const pieces = [];
    let from = this.#number(at);
    for (let pair = at + 4; ; pair += 8) {
      const size = this.#number(pair);
      const part = this.#number(pair + 4);
      pieces.push(this.#part(from, size));
      from += size;
      // The last piece has a zero at the end.
      if (part === END_OF_PIECES) return Buffer.concat(pieces).subarray(0, -1);
      if (!parts[part]) throw damaged();
      const name = parts[part].toString("latin1").replace(/\0$/, "");
      // The "I" is a flag of the C library of Linux, and not the name of a type.
      pieces.push(Buffer.from(name === "I" ? name : `<${name}>`));
    }
  }
}

function decoderFor(name) {
  try {
    return new Decoder(name, { ignoreBOM: true });
  } catch {
    return new Decoder("latin1");
  }
}

// What is before and after a byte, or everything if it is not there.
function cut(bytes, byte) {
  const at = bytes.indexOf(byte);
  return at === -1 ? [bytes] : [bytes.subarray(0, at), bytes.subarray(at + 1)];
}

function* entry(keyword, text) {
  const escape = (line) => line.replace(/[\n\t\r\b\f\v\x07"\\]/g, (character) => ESCAPES[character]);
  const lines = text.split(/(?<=\n)/).map((line) => `"${escape(line)}"`);
  if (lines.length === 1) yield `${keyword} ${lines[0]}`;
  else yield* [`${keyword} ""`, ...lines];
}

const damaged = () => new Unreadable("the MO file is damaged");
