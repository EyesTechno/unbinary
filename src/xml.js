import { Decoder } from "./encoding.js";
import { LIMITS, Unreadable } from "./limits.js";

const NAME = /[^\s/>]+/y;
const ATTRIBUTE = /\s*(?:(\/?>)|([^\s=<>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'))/y;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

// Yields what the XML has, in order: { open: name, attributes }, { close: name } and { text }.
// `prefixes` maps namespace URIs to the prefix to use in names, whatever the file uses.
// A DOCTYPE is an error, so there are no entities to expand or files to include. With `entities`, which has more names
// of characters and their text, it is skipped without reading what it declares.
export const readXml = (bytes, prefixes = {}, entities = undefined) =>
  new XmlReader(decode(bytes), prefixes, entities).events();

// An object without the names that every object has, such as "constructor". Those of Object.create(null) are slower.
function Attributes() {}
Attributes.prototype = Object.create(null);

class XmlReader {
  #xml;
  #prefixes;
  #entities;
  #at = 0;
  // The elements that are not closed yet.
  #open = [];
  // The prefix to use for each one of the file, in this part of it.
  #scope = { xml: "xml" };

  constructor(xml, prefixes, entities) {
    this.#xml = xml;
    this.#prefixes = prefixes;
    this.#entities = entities;
  }

  *events() {
    const xml = this.#xml;
    while (this.#at < xml.length) {
      const tag = xml.indexOf("<", this.#at);
      const textEnd = tag === -1 ? xml.length : tag;
      if (textEnd > this.#at && this.#open.length > 0) yield { text: this.#unescape(xml.slice(this.#at, textEnd)) };
      if (tag === -1) break;

      const kind = xml[tag + 1];
      if (kind === "?") this.#at = after(xml, "?>", tag + 2);
      else if (kind === "!") {
        const text = this.#readDeclaration(tag);
        if (text !== undefined) yield { text };
      } else if (kind === "/") yield { close: this.#readClose(tag) };
      else {
        const { name, attributes, isEmpty } = this.#readOpen(tag);
        yield { open: name, attributes };
        if (isEmpty) yield { close: this.#leave().name };
        else if (this.#open.length > LIMITS.depth) throw new Unreadable("its XML is nested too deeply");
      }
    }
    if (this.#open.length > 0) throw damaged();
  }

  #unescape(text) {
    return replaceEntities(text, this.#entities);
  }

  // Goes past a comment, a DOCTYPE or a piece of text without entities, and returns that text.
  #readDeclaration(tag) {
    const xml = this.#xml;
    if (xml.startsWith("<!--", tag)) {
      this.#at = after(xml, "-->", tag + 4);
      return undefined;
    }
    if (xml.startsWith("<![CDATA[", tag)) {
      this.#at = after(xml, "]]>", tag + 9);
      return xml.slice(tag + 9, this.#at - 3);
    }
    if (this.#entities && this.#open.length === 0 && xml.startsWith("<!DOCTYPE", tag)) {
      this.#at = afterDoctype(xml, tag);
      return undefined;
    }
    throw new Unreadable("its XML has a DOCTYPE, which is not read for safety");
  }

  #readClose(tag) {
    this.#at = after(this.#xml, ">", tag + 2);
    const element = this.#leave();
    if (!element || element.raw !== this.#xml.slice(tag + 2, this.#at - 1).trimEnd()) throw damaged();
    return element.name;
  }

  // The last element that is open, which ends here. The prefixes are again the ones from before it.
  #leave() {
    const element = this.#open.pop();
    if (element) this.#scope = element.outerScope;
    return element;
  }

  #readOpen(tag) {
    NAME.lastIndex = tag + 1;
    const raw = NAME.exec(this.#xml)?.[0];
    if (!raw) throw damaged();
    const outerScope = this.#scope;
    const { found, isEmpty } = this.#readAttributes(NAME.lastIndex);

    const name = rename(raw, this.#scope, this.#scope[""]);
    const attributes = new Attributes();
    for (const [key, value] of found) attributes[rename(key, this.#scope)] = value;
    this.#open.push({ raw, name, outerScope });
    return { name, attributes, isEmpty };
  }

  // The names and values until the end of the tag. The ones for namespaces change the prefixes instead.
  #readAttributes(start) {
    const found = [];
    ATTRIBUTE.lastIndex = start;
    for (;;) {
      const match = ATTRIBUTE.exec(this.#xml);
      if (!match) throw damaged();
      const [, end, name, inDoubleQuotes, inSingleQuotes] = match;
      if (end) {
        this.#at = ATTRIBUTE.lastIndex;
        return { found, isEmpty: end === "/>" };
      }
      const value = this.#unescape(inDoubleQuotes ?? inSingleQuotes);
      if (name === "xmlns") this.#setPrefix("", value);
      else if (name.startsWith("xmlns:")) this.#setPrefix(name.slice("xmlns:".length), value);
      else found.push([name, value]);
    }
  }

  #setPrefix(prefix, address) {
    this.#scope = { ...this.#scope, [prefix]: this.#prefixes[address] ?? "?" };
  }
}

// The same as readXml, but the elements in `whole` come at once, as { element: { name, attributes, children } }.
// This way a large document does not have to be in memory.
export function* readXmlParts(bytes, prefixes, whole, entities) {
  const events = readXml(bytes, prefixes, entities);
  for (const event of events) yield whole.has(event.open) ? { element: readElement(event, events) } : event;
}

// The whole document as { name, attributes, children }, where each child is another element or a string.
export function readXmlTree(bytes, prefixes, entities) {
  // An element around the document, so that all of it is read and what comes after its end has to be valid too.
  const [root] = readElement({}, readXml(bytes, prefixes, entities)).children;
  if (!root) throw damaged();
  return root;
}

// The element that an event opens. Takes the events until the one that closes it, or all if there is none.
export function readElement({ open: name, attributes }, events) {
  const element = { name, attributes, children: [] };
  const open = [element];
  while (open.length > 0) {
    const { value: event, done } = events.next();
    if (done) break;
    if (event.open) {
      const inner = { name: event.open, attributes: event.attributes, children: [] };
      open.at(-1).children.push(inner);
      open.push(inner);
    } else if (event.close) open.pop();
    else open.at(-1).children.push(event.text);
  }
  return element;
}

function decode(bytes) {
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  else {
    const declared = /^<\?xml[^>]*?encoding\s*=\s*["']([\w.-]+)["']/.exec(bytes.toString("latin1", 0, 200));
    // Without a byte order mark, this declaration could not be read if it really were UTF-16.
    if (declared && !/^utf-?16/i.test(declared[1])) encoding = declared[1];
  }
  let text;
  try {
    text = new Decoder(encoding).decode(bytes);
  } catch {
    throw new Unreadable("its XML has an unknown encoding");
  }
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

function replaceEntities(text, more = {}) {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (_, decimal, hex, name) => {
    if (name) {
      if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name];
      if (Object.hasOwn(more, name)) return more[name];
      throw new Unreadable("its XML has an unknown entity");
    }
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    if (code > 0x10ffff) throw damaged();
    return String.fromCodePoint(code);
  });
}

function rename(raw, scope, fallback) {
  const colon = raw.indexOf(":");
  if (colon === -1) return fallback === undefined ? raw : `${fallback}:${raw}`;
  return `${scope[raw.slice(0, colon)] ?? "?"}:${raw.slice(colon + 1)}`;
}

function after(xml, end, from) {
  const at = xml.indexOf(end, from);
  if (at === -1) throw damaged();
  return at + end.length;
}

// A ">" inside quotes or brackets is not the end.
function afterDoctype(xml, from) {
  const special = /["'[>]/g;
  special.lastIndex = from;
  for (let match = special.exec(xml); match; match = special.exec(xml)) {
    if (match[0] === ">") return special.lastIndex;
    if (match[0] === "[") {
      const end = /\]\s*>/g;
      end.lastIndex = special.lastIndex;
      if (end.test(xml)) return end.lastIndex;
      throw damaged();
    }
    special.lastIndex = after(xml, match[0], special.lastIndex);
  }
  throw damaged();
}

const damaged = () => new Unreadable("its XML is damaged");
