// What formats.test.js needs from the code of the page, for child.js.
import { Buffer } from "../../page/node/buffer.js";
import formats from "../../page/formats.js";
import phrases from "../../page/texts/es-phrases.js";
import { File } from "../../src/file.js";
import { LIMITS, Unreadable } from "../../src/limits.js";
import { isList, Phrase, Word } from "../../src/phrase.js";
import { toText } from "../../src/text.js";

globalThis.read = (bytes, limits) => {
  Object.assign(LIMITS, limits);
  try {
    return { text: toText(new File(new Buffer(bytes)), formats.map(checked)) };
  } catch (error) {
    const problem = error instanceof Unreadable ? error.message : "it is damaged";
    return { problem, text: problem };
  }
};

// The same format, which fails if the page could not say one of its lines in another language. So every test of a
// format is also one of its translation.
const checked = (format) => ({
  ...format,
  *lines(file) {
    let isDescription = false;
    for (const line of format.lines(file)) {
      if (String(line).startsWith("== ")) isDescription = /^== (Formats|Styles|Normal format|Protection)\b/.test(line);
      else if (isDescription && line !== "" && !(line instanceof Phrase))
        throw new Unreadable(`without a phrase: ${line}`);
      if (line instanceof Phrase) check(line);
      yield line;
    }
  },
});

function check(value) {
  if (value instanceof Phrase) {
    const id = value.id.trim();
    // A name of the file can be any, and then it stays as it is.
    if (!(value instanceof Word) && /[a-z]/i.test(id.replace(/\{\d+\}/g, "")) && !Object.hasOwn(phrases, id))
      throw new Unreadable(`without a translation: ${id}`);
    value.values.forEach(check);
    if (isList(value)) check(value.between);
  } else if (Object.hasOwn(phrases, String(value)))
    throw new Unreadable(`in the words of unbinary, and not a phrase: ${value}`);
}
