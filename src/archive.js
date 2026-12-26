import { sha256 } from "./checksum.js";
import { LIMITS, Unreadable } from "./limits.js";

// NSKeyedArchiver saves objects in one long list inside a property list, where each one has the numbers of the
// others that it uses. This follows them, to show the objects one inside another.

const SHORT_DATA = 32;
// Milliseconds between 1970 and 2001, where Apple starts to count.
const EPOCH = 978_307_200_000;

export function isArchive({ readObject, top }) {
  const { $archiver, $objects, $top } = partsOf(readObject(top));
  return readObjectType($archiver) === "string" && readObjectType($objects) === "array" && readObjectType($top) === "dict";

  function readObjectType(index) {
    return index === undefined ? undefined : readObject(index).type;
  }
}

const partsOf = ({ type, value }) => Object.assign(Object.create(null), type === "dict" ? Object.fromEntries(value) : {});

// `readObject(index)` gives { type, value }, where the value of a list or dictionary has the indexes of others.
export function* archiveLines({ readObject, top }) {
  const { $archiver, $objects, $top } = partsOf(readObject(top));
  const objects = readObject($objects).value;
  // Where each object was shown first. After that it is only named, so objects that contain themselves have an end.
  const places = new Map([[0, "null"]]);

  yield `== Archive of ${readObject($archiver).value}`;
  for (const [name, index] of readObject($top).value) yield* show(name, index, name, 0);
  const unused = objects.length - places.size;
  if (unused > 0) yield `Objects that nothing uses: ${unused}`;

  // Writes "<label>: <value>", and below it what the value has inside.
  function* show(label, index, place, depth) {
    if (depth > LIMITS.depth) throw new Unreadable("it is nested too deeply");
    const start = `${"  ".repeat(depth)}${label}${label === "-" ? "" : ":"} `;
    const object = resolve(index);
    const isNew = object.number === undefined || !places.has(object.number);
    if (isNew && object.number !== undefined) places.set(object.number, place);
    if (object.type !== "dict" && object.type !== "array") {
      yield start + showSimple(object);
      return;
    }

    const { $class, ...properties } = partsOf(object);
    const name = $class === undefined ? { array: "list", dict: "dictionary" }[object.type] : className($class);
    if (!isNew) {
      yield `${start}${name}, the same as ${places.get(object.number)}`;
      return;
    }
    const known = showKnown(properties);
    yield start + name + (known === undefined ? "" : ` ${known}`);
    if (known !== undefined) return;
    if (object.type === "array") yield* showList(object.value, place, depth + 1);

    const items = listOf(properties["NS.objects"]);
    const keys = listOf(properties["NS.keys"]);
    const isDictionary = items && keys?.length === items.length;
    for (const [property, item] of Object.entries(properties)) {
      if (isDictionary && (property === "NS.keys" || property === "NS.objects")) continue;
      if (items && !keys && property === "NS.objects") yield* showList(items, place, depth + 1);
      else yield* show(property, item, `${place}/${property}`, depth + 1);
    }
    if (isDictionary) yield* showPairs(keys, items, place, depth + 1);
  }

  function* showList(items, place, depth) {
    for (const [at, item] of items.entries()) yield* show("-", item, `${place}/${at}`, depth);
  }

  // By key, because the order changes from one save to the next.
  function* showPairs(keys, items, place, depth) {
    const pairs = keys.map((key, at) => ({ key, item: items[at], object: resolve(key) }));
    const isSimple = ({ object: { type } }) => type !== "dict" && type !== "array";
    const text = ({ object }) => (object.type === "string" ? object.value : showSimple(object));
    const simple = pairs.filter(isSimple).map((pair) => ({ ...pair, name: text(pair) }));
    simple.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const { name, item, object } of simple) {
      if (object.number !== undefined && !places.has(object.number)) places.set(object.number, place);
      yield* show(name, item, `${place}/${name}`, depth);
    }
    for (const { key, item } of pairs.filter((pair) => !isSimple(pair))) {
      yield* show("Key", key, `${place}/key`, depth);
      yield* show("Value", item, `${place}/value`, depth);
    }
  }

  // What is at an index, or the object with that number if it is a reference.
  function resolve(index) {
    const object = readObject(index);
    if (object.type !== "uid") return object;
    const number = Number(object.value);
    if (number >= objects.length) throw damaged();
    if (number === 0) return { type: "null", value: "null", number };
    const target = readObject(objects[number]);
    if (target.type === "uid") throw damaged();
    return { ...target, number };
  }

  function className(index) {
    const { number, ...object } = resolve(index);
    if (number !== undefined && !places.has(number)) places.set(number, "class");
    const { $classname } = partsOf(object);
    if ($classname === undefined) throw damaged();
    return readObject($classname).value;
  }

  function listOf(index) {
    const object = index === undefined ? undefined : readObject(index);
    return object?.type === "array" ? object.value : undefined;
  }

  // For the objects of Apple that only are a value, such as a date.
  function showKnown(properties) {
    const [[name, index] = [], ...others] = Object.entries(properties);
    if (others.length > 0 || !/^NS\.(time|uuidbytes|string|bytes|data)$/.test(name)) return undefined;
    const object = resolve(index);
    if (object.type === "dict" || object.type === "array") return undefined;
    if (object.number !== undefined && !places.has(object.number)) places.set(object.number, "value");
    const { type, value } = object;
    if (name === "NS.time" && type === "real") {
      const date = new Date(Math.round(object.real * 1000) + EPOCH);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    if (name === "NS.uuidbytes" && type === "data" && value.length === 16) {
      return value.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-").toUpperCase();
    }
    return showSimple(object);
  }
}

function showSimple({ type, value }) {
  if (type === "string") return `'${value}'`;
  if (type !== "data") return String(value);
  if (value.length <= SHORT_DATA) return `x'${value.toString("hex")}'`;
  return `data of ${value.length} bytes ${sha256(value).slice(0, 16)}`;
}

const damaged = () => new Unreadable("the archive in the property list is damaged");
