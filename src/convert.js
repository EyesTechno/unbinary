import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeBytes } from "./checksum.js";
import { followPointer } from "./lfs.js";
import { LIMITS } from "./limits.js";

const CHILD = fileURLToPath(new URL("child.js", import.meta.url));

// Returns { text }, or { text, problem } if the file could not be read. Then the text is one line that says why.
// `folder` and `allows` are for files of Git LFS, as in lfs.js, and `signal` stops it.
export async function convert(name, limits = {}, { folder: repository, allows, signal } = {}) {
  const path = followPointer(name, repository, allows);
  const folder = join(tmpdir(), `unbinary-${randomUUID()}`);
  const { text, problem } = await runChild({ path, folder, limits }, { ...LIMITS, ...limits }, signal);
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  signal?.throwIfAborted();

  if (!problem) return { text };
  return { problem, text: `unbinary could not read this file: ${problem}. ${describeFile(path)}\n` };
}

// Another process can be stopped at any point if a file takes too much time or memory, even in native code.
function runChild(request, { seconds, memoryMegabytes }, signal) {
  const args = [`--max-old-space-size=${memoryMegabytes}`, "--disable-warning=ExperimentalWarning", CHILD];
  const options = { timeout: seconds * 1000, killSignal: "SIGKILL", maxBuffer: Infinity, windowsHide: true, signal };
  return new Promise((resolve) => {
    execFile(process.execPath, [...args, JSON.stringify(request)], options, (error, stdout, stderr) => {
      if (!error) resolve({ text: stdout });
      else if (error.killed) resolve({ problem: `it took more than ${seconds} seconds` });
      else if (stderr.includes("out of memory")) resolve({ problem: "it needs too much memory" });
      else resolve({ problem: error.code === 1 && stdout ? stdout : "it is damaged" });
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
    for (let read; (read = readSync(file, buffer)) > 0; size += read) hash.update(buffer.subarray(0, read));
  } finally {
    closeSync(file);
  }
  return describeBytes(size, hash.digest("hex"));
}
