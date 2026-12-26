import { readFileSync, statSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { File } from "./file.js";
import { loadFormats } from "./formats.js";
import { LIMITS, Unreadable } from "./limits.js";
import { toText } from "./text.js";

const { path, folder, limits } = workerData;
Object.assign(LIMITS, limits);
// Node warns that its SQLite module is new, which would show up in the middle of a diff.
process.emitWarning = () => {};

try {
  if (statSync(path).size > LIMITS.fileBytes) throw new Unreadable("it is too large");
  const text = toText(new File(readFileSync(path), folder), await loadFormats());
  parentPort.postMessage({ text });
} catch (error) {
  parentPort.postMessage({ problem: error instanceof Unreadable ? error.message : "it is damaged" });
}
