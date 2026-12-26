import { checksum } from "./checksum.js";
import { LIMITS, Unreadable } from "./limits.js";
import { compareTexts } from "./order.js";

// NSKeyedArchiver saves objects in one long list inside a property list, where each one has the numbers of the
// others that it uses. This follows them, to show the objects one inside another.

const SHORT_DATA = 32;
// Milliseconds between 1970 and 2001, where Apple starts to count.
const EPOCH = 978_307_200_000;

export function isArchive({ readObject, top }) {
  const { $archiver, $objects, $top } = partsOf(readObject(top));
  const isOf = (type, index) => index !== undefined && readObject(index).type === type;
  return isOf("string", $archiver) && isOf("array", $objects) && isOf("dict", $top);
}

const partsOf = ({ type, value }) =>
  Object.assign(Object.create(null), type === "dict" ? Object.fromEntries(value) : {});

// `readObject(index)` gives { type, value }, where the value of a list or dictionary has the indexes of others.
export const archiveLines = ({ readObject, top }) => new Archive(readObject, top).lines();

class Archive {
  #readObject;
  #archiver;
  #objects;
  #top;
  // Where each object was shown first. After that it is only named, so objects that contain themselves have an end.
  #places = new Map([[0, "null"]]);

  constructor(readObject, top) {
    const { $archiver, $objects, $top } = partsOf(readObject(top));
    this.#readObject = readObject;
    this.#archiver = readObject($archiver).value;
    this.#objects = readObject($objects).value;
    this.#top = readObject($top).value;
  }

  *lines() {
    yield `== Archive of ${this.#archiver}`;
    for (const [name, index] of this.#top) yield* this.#show(name, index, name, 0);
    const unused = this.#objects.length - this.#places.size;
    if (unused > 0) yield `Objects that nothing uses: ${unused}`;
  }

  // Writes "<label>: <value>", and below it what the value has inside.
  *#show(label, index, place, depth) {
    if (depth > LIMITS.depth) throw new Unreadable("it is nested too deeply");
    const start = `${"  ".repeat(depth)}${label}${label === "-" ? "" : ":"} `;
    const object = this.#resolve(index);
    const isNew = this.#markShown(object, place);
    if (isSimple(object)) {
      yield start + showSimple(object);
      return;
    }

    const { $class, ...properties } = partsOf(object);
    const name = $class === undefined ? NAMES[object.type] : this.#className($class);
    if (!isNew) {
      yield `${start}${name}, the same as ${this.#places.get(object.number)}`;
      return;
    }
    const known = this.#showKnown(properties);
    if (known !== undefined) {
      yield `${start}${name} ${known}`;
      return;
    }
    yield start + name;
    if (object.type === "array") yield* this.#showList(object.value, place, depth + 1);
    yield* this.#showProperties(properties, place, depth + 1);
  }

  // Says if the object was not shown before. The ones that are not in the list have no number.
  #markShown({ number }, place) {
    if (number === undefined) return true;
    if (this.#places.has(number)) return false;
    this.#places.set(number, place);
    return true;
  }

  *#showProperties(properties, place, depth) {
    const items = this.#listOf(properties["NS.objects"]);
    const keys = this.#listOf(properties["NS.keys"]);
    const isDictionary = items && keys?.length === items.length;
    for (const [property, item] of Object.entries(properties)) {
      if (isDictionary && (property === "NS.keys" || property === "NS.objects")) continue;
      if (items && !keys && property === "NS.objects") yield* this.#showList(items, place, depth);
      else yield* this.#show(property, item, `${place}/${property}`, depth);
    }
    if (isDictionary) yield* this.#showPairs(keys, items, place, depth);
  }

  *#showList(items, place, depth) {
    for (const [at, item] of items.entries()) yield* this.#show("-", item, `${place}/${at}`, depth);
  }

  // By key, because the order changes from one save to the next.
  *#showPairs(keys, items, place, depth) {
    const pairs = keys.map((key, at) => ({ key, item: items[at], object: this.#resolve(key) }));
    const text = (object) => (object.type === "string" ? object.value : showSimple(object));
    const simple = pairs.filter(({ object }) => isSimple(object)).map((pair) => ({ ...pair, name: text(pair.object) }));
    simple.sort((a, b) => compareTexts(a.name, b.name));
    for (const { name, item, object } of simple) {
      this.#markShown(object, place);
      yield* this.#show(name, item, `${place}/${name}`, depth);
    }
    for (const { key, item, object } of pairs) {
      if (isSimple(object)) continue;
      yield* this.#show("Key", key, `${place}/key`, depth);
      yield* this.#show("Value", item, `${place}/value`, depth);
    }
  }

  // What is at an index, or the object with that number if it is a reference.
  #resolve(index) {
    const object = this.#readObject(index);
    if (object.type !== "uid") return object;
    const number = Number(object.value);
    if (number >= this.#objects.length) throw damaged();
    if (number === 0) return { type: "null", value: "null", number };
    const target = this.#readObject(this.#objects[number]);
    if (target.type === "uid") throw damaged();
    return { ...target, number };
  }

  #className(index) {
    const object = this.#resolve(index);
    this.#markShown(object, "class");
    const { $classname } = partsOf(object);
    if ($classname === undefined) throw damaged();
    return this.#readObject($classname).value;
  }

  #listOf(index) {
    const object = index === undefined ? undefined : this.#readObject(index);
    return object?.type === "array" ? object.value : undefined;
  }

  // For the objects of Apple that only are a value, such as a date.
  #showKnown(properties) {
    const [[name, index] = [], ...others] = Object.entries(properties);
    if (others.length > 0 || !/^NS\.(time|uuidbytes|string|bytes|data)$/.test(name)) return undefined;
    const object = this.#resolve(index);
    if (!isSimple(object)) return undefined;
    this.#markShown(object, "value");
    const { type, value } = object;
    if (name === "NS.time" && type === "real") {
      const date = new Date(Math.round(object.real * 1000) + EPOCH);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    if (name === "NS.uuidbytes" && type === "data" && value.length === 16) {
      return value
        .toString("hex")
        .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-")
        .toUpperCase();
    }
    return showSimple(object);
  }
}

const NAMES = { array: "list", dict: "dictionary" };
const isSimple = ({ type }) => type !== "dict" && type !== "array";

function showSimple({ type, value }) {
  if (type === "string") return `'${value}'`;
  if (type !== "data") return String(value);
  if (value.length <= SHORT_DATA) return `x'${value.toString("hex")}'`;
  return `data of ${checksum(value)}`;
}

const damaged = () => new Unreadable("the archive in the property list is damaged");
