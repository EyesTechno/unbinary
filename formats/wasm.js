import { checksum } from "../src/checksum.js";
import { Unreadable } from "../src/limits.js";
import { section } from "../src/office.js";

// By their number.
const SECTIONS = [
  "custom",
  "types",
  "imports",
  "functions",
  "tables",
  "memories",
  "globals",
  "exports",
  "start",
  "elements",
  "code",
  "data",
  "data count",
  "tags",
];
const COUNTED = { tables: "Tables", globals: "Globals", elements: "Elements", data: "Data blocks", tags: "Tags" };
const VALUES = {
  0x7f: "i32",
  0x7e: "i64",
  0x7d: "f32",
  0x7c: "f64",
  0x7b: "v128",
  0x78: "i8",
  0x77: "i16",
  0x74: "nullexnref",
  0x73: "nullfuncref",
  0x72: "nullexternref",
  0x71: "nullref",
  0x70: "funcref",
  0x6f: "externref",
  0x6e: "anyref",
  0x6d: "eqref",
  0x6c: "i31ref",
  0x6b: "structref",
  0x6a: "arrayref",
  0x69: "exnref",
};

export default {
  id: "wasm",
  title: "WebAssembly",
  extensions: ["wasm"],

  matches: ({ bytes }) => bytes.length >= 8 && bytes.readUInt32BE(0) === 0x0061736d,

  *lines({ bytes }) {
    if (bytes.readUInt32LE(4) !== 1) throw new Unreadable("it is not a module of version 1. It can be a component");
    const module = readModule(readSections(bytes));
    yield* moduleLines(module);
    yield* section(
      "Imports",
      module.imports.map((item) => `${item.name}: ${describe(module, item)}`),
    );
    yield* section(
      "Exports",
      module.exports.map((item) => exportLine(module, item)),
    );
    yield* section("Functions", functionLines(module));
    yield "";
    yield "== Sections";
    yield* module.sections.map(sectionLine);
  },
};

const KINDS = ["function", "table", "memory", "global", "tag"];

function readModule(sections) {
  const contentOf = (name) => sections.find(({ id }) => id === SECTIONS.indexOf(name))?.content;
  const types = readTypes(contentOf("types"));
  const imports = readList(contentOf("imports"), (reader) => {
    const name = `${reader.text()}.${reader.text()}`;
    return { name, ...readImport(reader) };
  });
  // Functions and memories are numbered with the imported ones first.
  const imported = (kind) => imports.filter((item) => item.kind === kind).map(({ type }) => type);
  const functions = readList(contentOf("functions"), (reader) => reader.number());
  const memories = readList(contentOf("memories"), (reader) => readLimits(reader, " pages"));
  const exports = readList(contentOf("exports"), (reader) => {
    return { name: reader.text(), kind: KINDS[reader.byte()], index: reader.number() };
  });

  const names = readNames(sections.find(({ name }) => name === "name")?.content);
  const known = new Set(names.keys());
  for (const { name, kind, index } of exports) if (kind === "function" && !known.has(index)) names.set(index, name);
  return {
    sections,
    contentOf,
    types,
    imports,
    functions: [...imported("function"), ...functions],
    memories: [...imported("memory"), ...memories],
    exports,
    // The number of the first function that is in the file.
    first: imported("function").length,
    nameOf: (index) => names.get(index) || "(no name)",
  };
}

function* moduleLines({ sections, contentOf, memories, nameOf }) {
  yield "== Module";
  for (const memory of memories) yield `Memory: ${memory}`;
  for (const [name, label] of Object.entries(COUNTED)) {
    const content = contentOf(name);
    if (content) yield `${label}: ${new Reader(content).number()}`;
  }
  const start = contentOf("start");
  if (start) yield `Runs at the start: ${nameOf(new Reader(start).number())}`;
  yield* producerLines(sections.find(({ name }) => name === "producers")?.content);
}

const signatureOf = ({ types }, index) => types[index] ?? `of type ${index}`;

function describe(module, { kind, type }) {
  return kind === "function" ? `function ${signatureOf(module, type)}` : `${kind} ${type}`;
}

function exportLine(module, { name, kind, index }) {
  const type = { function: module.functions, memory: module.memories }[kind]?.[index];
  return `${name}: ${type === undefined ? (kind ?? "unknown") : describe(module, { kind, type })}`;
}

function functionLines(module) {
  const { contentOf, functions, first, nameOf } = module;
  const sizes = readList(contentOf("code"), (reader) => reader.part().length);
  // Without its number, because a new function changes the numbers of all the ones after it.
  return sizes.map((size, index) => {
    const number = first + index;
    return `${nameOf(number)} ${signatureOf(module, functions[number])}: ${size} bytes`;
  });
}

function sectionLine({ id, name, content }) {
  return `${SECTIONS[id] ?? `type ${id}`}${name === undefined ? "" : ` ${name}`} ${checksum(content)}`;
}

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
      const values = readItems(reader, readValue);
      const results = readItems(reader, readValue);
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
