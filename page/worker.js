// Reads and compares the files, away from the page: a large or hostile file cannot freeze it, because the page can stop
// this at any moment.
import { Buffer } from "./node/buffer.js";
import { LIMITS } from "../src/limits.js";
import { Comparison, readFile } from "./comparison.js";
import formats from "./formats.js";

const ROWS = 300;
// The most that a page to download can have. The page makes it, and it has to stay quick.
const MOST_ROWS = 20_000;

let comparison;

const actions = {
  async compare({ files, phrases }, tell) {
    comparison = undefined;
    const contents = [];
    for (const file of files) {
      try {
        // Without this, the browser could run out of memory before the format says that the file is too large.
        if (file.size > LIMITS.fileBytes) contents.push({ problem: "it is too large" });
        else contents.push({ bytes: new Buffer(await file.arrayBuffer()) });
      } catch {
        contents.push({ problem: "the browser could not open it" });
      }
    }
    const [before, after] = contents.map(({ bytes }) => bytes);
    if (before && after && before.equals(after)) return { kind: "identical" };

    const sides = [];
    for (const [index, { bytes, problem }] of contents.entries()) {
      tell({ step: "read", index });
      sides.push(problem ? { problem } : readFile(bytes, formats));
    }
    if (sides.some(({ problem }) => problem)) return { kind: "unreadable", problems: sides.map(({ problem }) => problem) };
    tell({ step: "compare" });
    comparison = new Comparison(...sides, phrases);
    return { kind: "compared", ...comparison.summary(), hasNumbers: comparison.hasNumbers, parts: comparison.parts, looks: comparison.looks, tracked: comparison.tracked, ...comparison.next(ROWS) };
  },
  more: () => comparison.next(ROWS),
  all: () => comparison.first(MOST_ROWS),
  equal: ({ from, count }) => comparison.equalRows(from, count),
};

addEventListener("message", async ({ data: { id, action, ...values } }) => {
  try {
    const result = await actions[action](values, (progress) => postMessage({ id, progress }));
    postMessage({ id, result });
  } catch (error) {
    // The browser says this when there is no memory left.
    postMessage({ id, error: String(error) });
  }
});

postMessage({ ready: true });
