// What formats.test.js needs from the code of the page, for child.js.
import { Buffer } from "../../page/node/buffer.js";
import formats from "../../page/formats.js";
import { File } from "../../src/file.js";
import { LIMITS, Unreadable } from "../../src/limits.js";
import { toText } from "../../src/text.js";

globalThis.read = (bytes, limits) => {
  Object.assign(LIMITS, limits);
  try {
    return { text: toText(new File(new Buffer(bytes)), formats) };
  } catch (error) {
    const problem = error instanceof Unreadable ? error.message : "it is damaged";
    return { problem, text: problem };
  }
};
