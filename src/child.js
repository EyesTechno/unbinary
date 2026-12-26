import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { escapeUnsafe } from "./escape.js";
import { File } from "./file.js";
import { loadFormats } from "./formats.js";
import { LIMITS, Unreadable } from "./limits.js";
import { toText } from "./text.js";

// What convert.js starts for each file, as a program or as a worker. Gives the text, or the reason if there is none.
const { path, folder, limits } = parentPort ? workerData : JSON.parse(process.argv[2]);
Object.assign(LIMITS, limits);
if (!parentPort) {
  // Half more, because a large file can need the most of its own objects and also have a lot of bytes.
  const bytes = LIMITS.memoryMegabytes * 1.5 * 1024 * 1024;
  new Worker(new URL("memory-guard.js", import.meta.url), { workerData: { bytes } }).unref();
}

try {
  if (statSync(path).size > LIMITS.fileBytes) throw new Unreadable("it is too large");
  finish({ text: toText(new File(readFileSync(path), saveCopy), await loadFormats()) });
} catch (error) {
  // The reason can have names from the file.
  finish({ problem: error instanceof Unreadable ? escapeUnsafe(error.message) : "" });
}

function finish({ text, problem }) {
  if (parentPort) return parentPort.postMessage({ text, problem });
  if (text === undefined) process.exitCode = 1;
  process.stdout.write(text ?? problem);
}

// convert.js deletes the folder afterwards.
function saveCopy(bytes) {
  mkdirSync(folder, { mode: 0o700 });
  const copy = join(folder, "copy");
  writeFileSync(copy, bytes, { mode: 0o600 });
  return copy;
}
