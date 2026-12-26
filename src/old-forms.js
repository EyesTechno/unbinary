// The check boxes and lists in the forms of .doc and RTF files, which do not have what somebody chose as text.
import { checkBox } from "./office.js";

const [BOX, LIST] = [1, 2];
// If nobody chose anything yet, what counts is the choice of who made the form.
const NOT_CHOSEN = 25;

// The text to show, or undefined for other fields.
export function formChoice({ kind, chosen = NOT_CHOSEN, usual = 0, entries }) {
  const number = chosen === NOT_CHOSEN ? usual : chosen;
  if (kind === BOX) return checkBox(number === 1);
  return kind === LIST ? entries[number] : undefined;
}

// The same from the data that a .doc file has for the field.
export function choiceInData(data) {
  // Links have data too, which starts in another way.
  if (data.length < 12 || data.readUInt32LE(0) !== 0xffffffff) return undefined;
  const flags = data.readUInt16LE(4);
  const kind = flags & 3;
  if (kind !== BOX && kind !== LIST) return undefined;
  // After the flags come two sizes, the name, the default, and five texts that nobody sees in the document.
  const afterName = skipText(data, 10);
  const usual = data.readUInt16LE(afterName);
  let at = afterName + 2;
  for (let index = 0; kind === LIST && index < 5; index++) at = skipText(data, at);
  return formChoice({ kind, chosen: (flags >> 2) & 31, usual, entries: kind === LIST ? readEntries(data, at) : [] });
}

// A text has its length before it, and a zero after it.
const skipText = (data, at) => at + 4 + data.readUInt16LE(at) * 2;

// After a mark, the list says how many entries it has and how many bytes there are after each one.
function readEntries(data, start) {
  const entries = [];
  const count = data.readUInt16LE(start + 2);
  const more = data.readUInt16LE(start + 4);
  let at = start + 6;
  while (entries.length < count) {
    const end = at + 2 + data.readUInt16LE(at) * 2;
    if (end > data.length) throw new RangeError("The list is cut");
    entries.push(data.toString("utf16le", at + 2, end));
    at = end + more;
  }
  return entries;
}
