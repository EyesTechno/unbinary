import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { describeBytes } from "./checksum.js";
import { followPointer } from "./lfs.js";
import { LIMITS } from "./limits.js";
import { removeFolder, temporaryPath } from "./temporary.js";

const CHILD = new URL("child.js", import.meta.url);
const SLOW = (seconds) => `it took more than ${seconds} seconds`;
const HEAVY = "it needs too much memory";
const DAMAGED = "it is damaged";

// Returns { text }, or { text, problem } if the file could not be read. Then the text is one line that says why.
// `folder` and `allows` are for files of Git LFS, as in lfs.js, and `signal` stops it.
export async function convert(name, limits = {}, { folder: repository, allows, signal } = {}) {
  const path = followPointer(name, repository, allows);
  // The other process makes it, only if it needs one.
  const folder = temporaryPath();
  const { text, problem } = await run({ path, folder, limits }, { ...LIMITS, ...limits }, signal);
  removeFolder(folder);
  signal?.throwIfAborted();

  if (!problem) return { text };
  return { problem, text: `unbinary could not read this file: ${problem}. ${describeFile(path)}\n` };
}

// Some clients run an MCP server inside their own program, which is made with Electron. There, process.execPath is that
// program and not Node.js, so it cannot start another process.
const run = process.versions.electron ? runWorker : runChild;

// Another process can be stopped at any point if a file takes too much time or memory, even in native code.
function runChild(request, { seconds, memoryMegabytes }, signal) {
  const flags = [`--max-old-space-size=${memoryMegabytes}`, "--disable-warning=ExperimentalWarning"];
  const args = [...flags, fileURLToPath(CHILD), JSON.stringify(request)];
  const options = { timeout: seconds * 1000, killSignal: "SIGKILL", maxBuffer: Infinity, windowsHide: true, signal };
  return new Promise((resolve) => {
    execFile(process.execPath, args, options, (error, stdout, stderr) => {
      if (!error) resolve({ text: stdout });
      else if (error.killed) resolve({ problem: SLOW(seconds) });
      else if (stderr.includes("out of memory")) resolve({ problem: HEAVY });
      else resolve({ problem: error.code === 1 && stdout ? stdout : DAMAGED });
    });
  });
}

// The same in a thread. It cannot be stopped inside native code, but the limits are the same.
export function runWorker(request, { seconds, memoryMegabytes }, signal) {
  return new Promise((resolve) => {
    let result = { problem: DAMAGED };
    const resourceLimits = { maxOldGenerationSizeMb: memoryMegabytes };
    const worker = new Worker(CHILD, { workerData: request, resourceLimits });
    const stop = (problem) => {
      result = { problem };
      worker.terminate();
    };
    const time = setTimeout(stop, seconds * 1000, SLOW(seconds));
    // As memory-guard.js, but only with what this file added.
    const most = process.memoryUsage.rss() + memoryMegabytes * 1.5 * 1024 * 1024;
    const memory = setInterval(() => process.memoryUsage.rss() > most && stop(HEAVY), 50);
    const cancel = () => worker.terminate();
    signal?.addEventListener("abort", cancel);
    if (signal?.aborted) cancel();
    worker.once("message", ({ text, problem }) => {
      result = text === undefined ? { problem: problem || DAMAGED } : { text };
    });
    worker.once("error", ({ code }) => {
      if (code === "ERR_WORKER_OUT_OF_MEMORY") result = { problem: HEAVY };
    });
    worker.once("exit", () => {
      clearTimeout(time);
      clearInterval(memory);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    });
  });
}

// Works with files of any size, because it does not load them.
function describeFile(path) {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(1024 * 1024);
  const file = openSync(path, "r");
  let size = 0;
  try {
    let read = readSync(file, buffer);
    while (read > 0) {
      hash.update(buffer.subarray(0, read));
      size += read;
      read = readSync(file, buffer);
    }
  } finally {
    closeSync(file);
  }
  return describeBytes(size, hash.digest("hex"));
}
