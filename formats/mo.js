import { Decoder } from "../src/encoding.js";
import { Unreadable } from "../src/limits.js";

const MAGIC = 0x950412de;
const ESCAPES = { "\n": "\\n", "\t": "\\t", "\r": "\\r", "\b": "\\b", "\f": "\\f", "\v": "\\v", "\x07": "\\a", '"': '\\"', "\\": "\\\\" };

export default {
  id: "mo",
  title: "gettext MO",
  extensions: ["mo", "gmo"],

  matches: ({ bytes }) => bytes.length >= 28 && (bytes.readUInt32LE(0) === MAGIC || bytes.readUInt32BE(0) === MAGIC),

  // The same text as `msgunfmt --no-wrap --force-po`, which is what a .po file has without its comments.
  *lines({ bytes }) {
    const { messages, special } = readMessages(bytes);
    const header = messages.find(({ id }) => id.length === 0)?.text.toString("latin1") ?? "";
    const decoder = decoderFor(/^content-type:.*charset=([\w.:-]+)/im.exec(header)?.[1] ?? "utf-8");
    let isFirst = true;
    for (const { id, text, isSpecial } of concat(messages, special)) {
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

function readMessages(bytes) {
  const little = bytes.readUInt32LE(0) === MAGIC;
  const u32 = (at) => {
    if (at + 4 > bytes.length) throw damaged();
    return little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at);
  };
  if (u32(4) >>> 16 > 1) throw new Unreadable("it is from a version of gettext that unbinary does not know");
  const [count, ids, texts] = [u32(8), u32(12), u32(16)];
  const read = (at) => {
    const [size, from] = [u32(at), u32(at + 4)];
    if (from + size > bytes.length) throw damaged();
    return bytes.subarray(from, from + size);
  };
  const messages = readList(count, (index) => ({ id: read(ids + index * 8), text: read(texts + index * 8) }));
  if ((u32(4) & 0xffff) === 0) return { messages, special: [] };

  // Messages with parts such as "PRIu64", whose text is other on each system. They go between "<" and ">".
  const parts = readList(u32(28), (index) => read(u32(32) + index * 8));
  const join = (at) => {
    let from = u32(at);
    const pieces = [];
    for (let pair = at + 4; ; pair += 8) {
      const size = u32(pair);
      const part = u32(pair + 4);
      if (from + size > bytes.length) throw damaged();
      pieces.push(bytes.subarray(from, from + size));
      from += size;
      // The last piece has a zero at the end.
      if (part === 0xffffffff) return Buffer.concat(pieces).subarray(0, -1);
      if (!parts[part]) throw damaged();
      const name = parts[part].toString("latin1").replace(/\0$/, "");
      // The "I" is a flag of the C library of Linux, and not the name of a type.
      pieces.push(Buffer.from(name === "I" ? name : `<${name}>`));
    }
  };
  // One at a time, because all of them can point to the same long text, which would fill the memory.
  function* special() {
    checkLength(u32(36));
    for (let index = 0; index < u32(36); index++) {
      yield { id: join(u32(u32(40) + index * 4)), text: join(u32(u32(44) + index * 4)), isSpecial: true };
    }
  }
  return { messages, special: special() };

  function checkLength(length) {
    if (length > bytes.length / 4) throw damaged();
  }

  function readList(length, readItem) {
    checkLength(length);
    return Array.from({ length }, (_, index) => readItem(index));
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
  const lines = text.split(/(?<=\n)/).map((line) => `"${line.replace(/[\n\t\r\b\f\v\x07"\\]/g, (character) => ESCAPES[character])}"`);
  if (lines.length === 1) yield `${keyword} ${lines[0]}`;
  else yield* [`${keyword} ""`, ...lines];
}

const damaged = () => new Unreadable("the MO file is damaged");
