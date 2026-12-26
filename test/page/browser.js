// Makes the command line use the pieces of Node.js that the page has for browsers, to run the tests of the formats with
// them: node --import ./test/page/browser.js
import { register } from "node:module";

const PIECES = ["buffer", "crypto", "path", "zlib"];
const root = new URL("../../", import.meta.url).href;

// Node.js loads a second copy of this file, with "?hooks", and asks it for the address of each import.
if (!new URL(import.meta.url).searchParams.has("hooks")) {
  register(`${import.meta.url}?hooks`);
  // Only the process that reads a file. The tests use Node.js to make them.
  if (process.argv[1]?.endsWith("child.js")) {
    delete globalThis.Buffer;
    await import("../../page/node/buffer.js");
  }
}

export async function resolve(name, context, next) {
  const parent = context.parentURL ?? "";
  const isCore = parent.startsWith(`${root}src/`) || parent.startsWith(`${root}formats/`);
  const piece = PIECES.find((piece) => name === `node:${piece}`);
  if (isCore && piece && !/\/(child|convert|compare|summary|repository|lfs)\.js$/.test(parent)) return { url: `${root}page/node/${piece}.js`, shortCircuit: true };
  if (parent === `${root}src/child.js` && name === "node:fs") return { url: `${root}test/page/files.js`, shortCircuit: true };
  return next(name, context);
}
