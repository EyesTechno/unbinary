import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { describeFile } from "./checksum.js";
import { LIMITS } from "./limits.js";

// Returns { text }, or { text, problem } if the file could not be read. Then the text is one line that says why.
// It works in another thread, which can be stopped if a file takes too much time or memory.
export async function convert(path, limits = {}) {
  const { seconds, memoryMegabytes } = { ...LIMITS, ...limits };
  const folder = join(tmpdir(), `unbinary-${randomUUID()}`);
  const worker = new Worker(new URL("worker.js", import.meta.url), {
    workerData: { path, folder, limits },
    resourceLimits: { maxOldGenerationSizeMb: memoryMegabytes },
  });

  const { text, problem } = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ problem: `it took more than ${seconds} seconds` }), seconds * 1000);
    worker.once("message", resolve);
    worker.once("error", ({ code }) => {
      resolve({ problem: code === "ERR_WORKER_OUT_OF_MEMORY" ? "it needs too much memory" : "it is damaged" });
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      resolve({ problem: "it is damaged" });
    });
  });
  // A thread that is busy in native code cannot be stopped, only the whole program. textconv.sh then prints the line.
  const stuck = setTimeout(() => process.kill(process.pid, "SIGKILL"), 5000);
  await worker.terminate();
  clearTimeout(stuck);
  rmSync(folder, { recursive: true, force: true });

  if (!problem) return { text };
  return { problem, text: `unbinary could not read this file: ${problem}. ${describeFile(path)}\n` };
}
