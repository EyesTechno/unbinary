import { sha256 } from "../src/checksum.js";
import { Unreadable } from "../src/limits.js";

const SECTIONS = [
  "custom", "types", "imports", "functions", "tables", "memories", "globals", "exports", "start", "elements", "code",
  "data", "data count", "tags",
];
const COUNTED = { 4: "Tables", 6: "Globals", 9: "Elements", 11: "Data blocks", 13: "Tags" };
const VALUES = {
  0x7f: "i32", 0x7e: "i64", 0x7d: "f32", 0x7c: "f64", 0x7b: "v128", 0x78: "i8", 0x77: "i16", 0x74: "nullexnref",
  0x73: "nullfuncref", 0x72: "nullexternref", 0x71: "nullref", 0x70: "funcref", 0x6f: "externref", 0x6e: "anyref",
  0x6d: "eqref", 0x6c: "i31ref", 0x6b: "structref", 0x6a: "arrayref", 0x69: "exnref",
};

export default {
  id: "wasm",
  title: "WebAssembly",
  extensions: ["wasm"],

  matches: ({ bytes }) => bytes.length >= 8 && bytes.readUInt32BE(0) === 0x0061736d,

  *lines({ bytes }) {
    if (bytes.readUInt32LE(4) !== 1) throw new Unreadable("it is not a module of version 1. It can be a component");
    const sections = readSections(bytes);
    const find = (id) => sections.find((section) => section.id === id)?.content;
    const types = readTypes(find(1));
    const signature = (index) => types[index] ?? `of type ${index}`;

    const imports = readList(find(2), (reader) => {
      const name = `${reader.text()}.${reader.text()}`;
      return { name, ...readImport(reader) };
    });
    // Functions are numbered with the imported ones first.
    const functions = imports.filter(({ kind }) => kind === "function").map(({ type }) => type);
    functions.push(...readList(find(3), (reader) => reader.number()));
    const memories = imports.filter(({ kind }) => kind === "memory").map(({ type }) => type);
    memories.push(...readList(find(5), (reader) => readLimits(reader, " pages")));
    const exports = readList(find(7), (reader) => ({ name: reader.text(), kind: KINDS[reader.byte()], index: reader.number() }));

    const names = readNames(sections.find(({ name }) => name === "name")?.content);
    const named = new Set(names.keys());
    for (const { name, kind, index } of exports) if (kind === "function" && !named.has(index)) names.set(index, name);
    const first = imports.filter(({ kind }) => kind === "function").length;
    const nameOf = (index) => names.get(index) || "(no name)";

    yield "== Module";
    for (const memory of memories) yield `Memory: ${memory}`;
    for (const [id, label] of Object.entries(COUNTED)) {
      if (find(Number(id))) yield `${label}: ${new Reader(find(Number(id))).number()}`;
    }
    if (find(8)) yield `Runs at the start: ${nameOf(new Reader(find(8)).number())}`;
    yield* producerLines(sections.find(({ name }) => name === "producers")?.content);

    const describe = ({ kind, type }) => (kind === "function" ? `function ${signature(type)}` : `${kind} ${type}`);
    if (imports.length > 0) yield* ["", "== Imports"];
    for (const item of imports) yield `${item.name}: ${describe(item)}`;

    if (exports.length > 0) yield* ["", "== Exports"];
    for (const { name, kind, index } of exports) {
      const type = { function: functions, memory: memories }[kind]?.[index];
      yield `${name}: ${type === undefined ? (kind ?? "unknown") : describe({ kind, type })}`;
    }

    const sizes = readList(find(10), (reader) => reader.part().length);
    if (sizes.length > 0) yield* ["", "== Functions"];
    for (const [at, size] of sizes.entries()) {
      // Without its number, because a new function changes the numbers of all the ones after it.
      yield `${nameOf(first + at)} ${signature(functions[first + at])}: ${size} bytes`;
    }

    yield* ["", "== Sections"];
    for (const { id, name, content } of sections) {
      yield `${SECTIONS[id] ?? `type ${id}`}${name === undefined ? "" : ` ${name}`} ${content.length} bytes ${sha256(content).slice(0, 16)}`;
    }
  },
};

const KINDS = ["function", "table", "memory", "global", "tag"];

// Reads numbers of a variable size, texts and parts, one after another.
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.at = 0;
  }

  get isAtEnd() {
    return this.at >= this.bytes.length;
  }

  byte() {
    if (this.isAtEnd) throw damaged();
    return this.bytes[this.at++];
  }

  number() {
    let value = 0;
    for (let scale = 1; scale < 2 ** 70; scale *= 128) {
      const byte = this.byte();
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
    }
    throw damaged();
  }

  part() {
    const size = this.number();
    if (this.at + size > this.bytes.length) throw damaged();
    this.at += size;
    return this.bytes.subarray(this.at - size, this.at);
  }

  text() {
    return this.part().toString();
  }
}

function readSections(bytes) {
  const reader = new Reader(bytes.subarray(8));
  const sections = [];
  while (!reader.isAtEnd) {
    const id = reader.byte();
    const content = reader.part();
    if (id !== 0) sections.push({ id, content });
    else {
      const inside = new Reader(content);
      const name = inside.text();
      sections.push({ id, name, content: content.subarray(inside.at) });
    }
  }
  return sections;
}

function readList(content, readItem) {
  return content ? readItems(new Reader(content), readItem) : [];
}

function readItems(reader, readItem) {
  const count = reader.number();
  // Each one has at least a byte.
  if (count > reader.bytes.length) throw damaged();
  return Array.from({ length: count }, () => readItem(reader));
}

// The types of functions, as "(i32) -> i32", and undefined for those of other things, which nothing here shows.
function readTypes(content) {
  const types = [];
  const readField = (reader) => {
    readValue(reader);
    reader.byte();
  };
  const readType = (reader) => {
    let form = reader.byte();
    if (form === 0x50 || form === 0x4f) {
      // The types that this one extends.
      for (let left = reader.number(); left > 0; left--) reader.number();
      form = reader.byte();
    }
    if (form === 0x60) {
      const [values, results] = [readItems(reader, readValue), readItems(reader, readValue)];
      types.push(`(${values.join(", ")}) -> ${results.length === 1 ? results[0] : `(${results.join(", ")})`}`);
    } else {
      if (form === 0x5f) readItems(reader, readField);
      else if (form === 0x5e) readField(reader);
      else throw unknownType();
      types.push(undefined);
    }
  };
  readList(content, (reader) => {
    if (reader.bytes[reader.at] !== 0x4e) readType(reader);
    else {
      // Several that mention each other.
      reader.byte();
      readItems(reader, readType);
    }
  });
  return types;
}

function readValue(reader) {
  const byte = reader.byte();
  if (byte !== 0x63 && byte !== 0x64) {
    if (!VALUES[byte]) throw unknownType();
    return VALUES[byte];
  }
  // A reference to one of the types above, or to something that has a name.
  const target = VALUES[reader.bytes[reader.at]];
  const name = target ? target.replace("ref", "") : `type ${reader.number()}`;
  if (target) reader.byte();
  return `(ref ${byte === 0x63 ? "null " : ""}${name})`;
}

function readImport(reader) {
  const kind = KINDS[reader.byte()];
  if (kind === "function") return { kind, type: reader.number() };
  if (kind === "memory") return { kind, type: readLimits(reader, " pages") };
  if (kind === "table") {
    const type = readValue(reader);
    return { kind, type: `of ${type}, ${readLimits(reader, "")}` };
  }
  if (kind === "global") {
    const type = readValue(reader);
    return { kind, type: `${type}${reader.byte() === 1 ? ", can change" : ""}` };
  }
  if (kind !== "tag") throw damaged();
  reader.byte();
  return { kind, type: `of type ${reader.number()}` };
}

function readLimits(reader, unit) {
  const flags = reader.byte();
  const least = reader.number();
  const most = flags & 1 ? ` to ${reader.number()}` : " or more";
  if (flags & 8) reader.number();
  return `${least}${most}${unit}${flags & 2 ? ", shared" : ""}${flags & 4 ? ", 64 bits" : ""}`;
}

// The names of functions, by number, that compilers leave for debugging.
function readNames(content) {
  const names = new Map();
  if (!content) return names;
  const reader = new Reader(content);
  while (!reader.isAtEnd) {
    const id = reader.byte();
    const part = reader.part();
    if (id === 1) readList(part, (inside) => names.set(inside.number(), inside.text()));
  }
  return names;
}

// Which programs made it.
function* producerLines(content) {
  const fields = readList(content, (reader) => {
    return { field: reader.text(), values: readItems(reader, () => `${reader.text()} ${reader.text()}`.trim()) };
  });
  for (const { field, values } of fields) yield `Made with, ${field}: ${values.join(", ")}`;
}

const unknownType = () => new Unreadable("it has types that unbinary does not know");
const damaged = () => new Unreadable("the WebAssembly module is damaged");
