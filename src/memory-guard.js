import { writeSync } from "node:fs";
import { workerData } from "node:worker_threads";

// Runs next to child.js, which is too busy to look. Node only limits the memory of its own objects, and not the one of
// buffers, long texts and native code.
setInterval(() => {
  if (process.memoryUsage.rss() < workerData.bytes) return;
  writeSync(2, "out of memory\n");
  process.kill(process.pid, "SIGKILL");
}, 50);
