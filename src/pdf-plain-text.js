import { Text } from "./pdf-values.js";

// What the bytes of a title or a comment mean where they are not Latin-1.
const OWN_LETTERS = new Map([
  ...[..."\u02d8\u02c7\u02c6\u02d9\u02dd\u02db\u02da\u02dc"].map((letter, index) => [0x18 + index, letter]),
  ...[..."•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž"].map((letter, index) => [0x80 + index, letter]),
  [0xa0, "€"],
]);

// The text of a title, a comment or the value of a field, which is not in the encoding of any font.
export function plainText(value) {
  if (!(value instanceof Text)) return "";
  const { bytes } = value;
  const start = bytes.toString("latin1", 0, 3);
  if (start === "\xef\xbb\xbf") return bytes.toString("utf8", 3);
  if (start.startsWith("\xff\xfe")) return bytes.toString("utf16le", 2);
  if (start.startsWith("\xfe\xff")) {
    const letters = Buffer.from(bytes.subarray(2, bytes.length & ~1))
      .swap16()
      .toString("utf16le");
    // It can say its language between two of these.
    return letters.replace(/\x1b[^\x1b]*\x1b/g, "");
  }
  return Array.from(bytes, (byte) => OWN_LETTERS.get(byte) ?? String.fromCharCode(byte)).join("");
}
