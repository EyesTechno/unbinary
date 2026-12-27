import { say } from "./phrase.js";
import { childOf, childrenOf, findRecord, RECORD } from "./slide-records.js";
import { textsIn } from "./slide-old-text.js";

const TABLE_PROPERTIES = 0x039f;
const PICTURE = 0x0104;
const PROPERTY_BYTES = 6;

// The shapes of a slide in the order of the file, which goes from back to front, as { isTitle, lines }. `outline` has
// the texts that PowerPoint keeps in the list of slides and not in the shape.
export function shapesOf(slide, outline, links) {
  const drawing = childOf(slide, RECORD.drawing, RECORD.shapes);
  // The background is a shape of its own, next to the group with all the others.
  return groupShapes(childOf(drawing, RECORD.group), { outline, links });
}

function groupShapes(group, context) {
  const [own, ...items] = childrenOf(group);
  if (own && isTable(own)) return [{ isTitle: false, lines: tableRows(items, context) }];
  return items.flatMap((item) => {
    if (item.type === RECORD.group) return groupShapes(item, context);
    return item.type === RECORD.shape ? [readShape(item, context)] : [];
  });
}

function readShape(shape, { outline, links }) {
  const parts = childrenOf(shape);
  const records = childrenOf(findRecord(parts, RECORD.textBox));
  const reference = findRecord(records, RECORD.outlineReference);
  const [text] = reference ? [outline[reference.content.readUInt32LE(0)]] : textsIn(records, links);
  const lines = text?.lines ?? [];
  const hasPicture = propertyOf(findRecord(parts, RECORD.shapeProperties), PICTURE) > 0;
  return {
    isTitle: Boolean(text?.isTitle) && lines.length > 0,
    lines: hasPicture ? [say`[picture]`, ...lines] : lines,
  };
}

const isTable = (own) => (propertyOf(childOf(own, RECORD.groupProperties), TABLE_PROPERTIES) & 1) === 1;

// The value of a property of a shape, or 0 if it does not have it.
function propertyOf(record, wanted) {
  if (!record) return 0;
  const { instance: count, content } = record;
  for (let at = 0; at < count * PROPERTY_BYTES && at + PROPERTY_BYTES <= content.length; at += PROPERTY_BYTES) {
    if ((content.readUInt16LE(at) & 0x3fff) === wanted) return content.readUInt32LE(at + 2);
  }
  return 0;
}

// The cells of a table are shapes, and what makes a row of them is their height. The lines between them have no text.
function tableRows(items, context) {
  const rows = new Map();
  for (const item of items) {
    const parts = item.type === RECORD.shape ? childrenOf(item) : [];
    const place = findRecord(parts, RECORD.childPlace)?.content;
    if (!place || !findRecord(parts, RECORD.textBox)) continue;
    const [left, top] = [place.readInt32LE(0), place.readInt32LE(4)];
    if (!rows.has(top)) rows.set(top, []);
    rows.get(top).push({ left, text: readShape(item, context).lines.join("<br>") });
  }
  const sorted = [...rows].sort(([one], [other]) => one - other);
  return sorted.map(([, cells]) => {
    const texts = cells.sort((one, other) => one.left - other.left).map(({ text }) => text);
    return `| ${texts.join(" | ")} |`;
  });
}
