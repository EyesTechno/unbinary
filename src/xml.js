import { Decoder } from "./encoding.js";
import { LIMITS, Unreadable } from "./limits.js";

const NAME = /[^\s/>]+/y;
const ATTRIBUTE = /\s*(?:(\/?>)|([^\s=<>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'))/y;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

// Yields what the XML has, in order: { open: name, attributes }, { close: name } and { text }.
// `prefixes` maps namespace URIs to the prefix to use in names, whatever the file uses.
// A DOCTYPE is an error, so there are no entities to expand or files to include. With `entities`, which has more names
// of characters and their text, it is skipped without reading what it declares.
export function* readXml(bytes, prefixes = {}, entities = undefined) {
  const unescape = (text) => replaceEntities(text, entities);
  const xml = decode(bytes);
  const open = [];
  let scope = { xml: "xml" };
  let at = 0;

  while (at < xml.length) {
    const tag = xml.indexOf("<", at);
    const textEnd = tag === -1 ? xml.length : tag;
    if (textEnd > at && open.length > 0) yield { text: unescape(xml.slice(at, textEnd)) };
    if (tag === -1) break;

    if (xml.startsWith("<!--", tag)) at = after(xml, "-->", tag + 4);
    else if (xml.startsWith("<?", tag)) at = after(xml, "?>", tag + 2);
    else if (xml.startsWith("<![CDATA[", tag)) {
      at = after(xml, "]]>", tag + 9);
      yield { text: xml.slice(tag + 9, at - 3) };
    } else if (entities && open.length === 0 && xml.startsWith("<!DOCTYPE", tag)) {
      at = afterDoctype(xml, tag);
    } else if (xml.startsWith("<!", tag)) {
      throw new Unreadable("its XML has a DOCTYPE, which is not read for safety");
    } else if (xml[tag + 1] === "/") {
      at = after(xml, ">", tag + 2);
      const element = open.pop();
      if (!element || element.raw !== xml.slice(tag + 2, at - 1).trimEnd()) throw damaged();
      scope = element.scope;
      yield { close: element.name };
    } else {
      NAME.lastIndex = tag + 1;
      const raw = NAME.exec(xml)?.[0];
      if (!raw) throw damaged();
      const found = [];
      const outer = scope;
      let match;
      ATTRIBUTE.lastIndex = NAME.lastIndex;
      while ((match = ATTRIBUTE.exec(xml)) && !match[1]) {
        const value = unescape(match[3] ?? match[4]);
        if (match[2] === "xmlns") scope = { ...scope, "": prefixes[value] ?? "?" };
        else if (match[2].startsWith("xmlns:")) scope = { ...scope, [match[2].slice(6)]: prefixes[value] ?? "?" };
        else found.push([match[2], value]);
      }
      if (!match) throw damaged();
      at = ATTRIBUTE.lastIndex;

      const name = rename(raw, scope, scope[""]);
      const attributes = Object.create(null);
      for (const [key, value] of found) attributes[rename(key, scope)] = value;
      yield { open: name, attributes };
      if (match[1] === "/>") {
        scope = outer;
        yield { close: name };
      } else {
        open.push({ raw, name, scope: outer });
        if (open.length > LIMITS.depth) throw new Unreadable("its XML is nested too deeply");
      }
    }
  }
  if (open.length > 0) throw damaged();
}

// The same as readXml, but the elements in `whole` come at once, as { element: { name, attributes, children } }.
// This way a large document does not have to be in memory.
export function* readXmlParts(bytes, prefixes, whole) {
  const open = [];
  for (const event of readXml(bytes, prefixes)) {
    if (event.open && (open.length > 0 || whole.has(event.open))) {
      const element = { name: event.open, attributes: event.attributes, children: [] };
      open.at(-1)?.children.push(element);
      open.push(element);
    } else if (open.length === 0) yield event;
    else if (event.close) {
      const element = open.pop();
      if (open.length === 0) yield { element };
    } else open.at(-1).children.push(event.text);
  }
}

// The whole document as { name, attributes, children }, where each child is another element or a string.
export function readXmlTree(bytes, prefixes, entities) {
  const top = { children: [] };
  const open = [top];
  for (const event of readXml(bytes, prefixes, entities)) {
    if (event.open) {
      const element = { name: event.open, attributes: event.attributes, children: [] };
      open.at(-1).children.push(element);
      open.push(element);
    } else if (event.close) open.pop();
    else open.at(-1).children.push(event.text);
  }
  if (!top.children[0]) throw damaged();
  return top.children[0];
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
