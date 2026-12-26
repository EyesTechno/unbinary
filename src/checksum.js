import { createHash } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const describeBytes = (size, checksum) => `${size} bytes, sha256 ${checksum}`;

// Works with files of any size, because it does not load them.
export function describeFile(path) {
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
