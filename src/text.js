import { isUtf8 } from "node:buffer";
import { describeBytes, sha256 } from "./checksum.js";
import { LIMITS, Unreadable } from "./limits.js";

// Control characters could change what the terminal shows, and so could the ones that change the direction of text.
const UNSAFE = /[\0-\x08\x0a-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ufeff]/g;
const SHORT = { "\n": "\\n", "\r": "\\r" };

export const escapeUnsafe = (text) =>
  text.replace(UNSAFE, (character) => SHORT[character] ?? `\\u{${character.codePointAt(0).toString(16)}}`);

// The text to compare. Throws Unreadable if there is none.
export function toText(file, formats) {
  const { bytes } = file;
  let problem;
  for (const format of formats) {
    try {
      if (!format.matches(file)) continue;
    } catch (error) {
      // Damaged, but it can still be another format.
      problem ??= error;
      continue;
    }
    return join(format.lines(file), bytes);
  }
  if (problem) throw problem;
  // Property lists can also be text, and Git LFS puts text in place of large files.
  if (isUtf8(bytes) && !bytes.includes(0)) return bytes.toString();
  throw new Unreadable("it is encrypted, damaged or in a format that unbinary does not know");
}

function join(lines, bytes) {
  const output = [];
  let length = 0;
  for (const line of lines) {
    output.push(escapeUnsafe(line));
    length += output.at(-1).length + 1;
    if (length > LIMITS.outputLength) throw new Unreadable("it has too much text");
  }
  // Without this, a change that no format shows would look like no change at all.
  output.push("", "== File", describeBytes(bytes.length, sha256(bytes)), "");
  return output.join("\n");
}
