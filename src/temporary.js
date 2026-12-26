import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A place for temporary files that nothing else uses.
export const temporaryPath = () => join(tmpdir(), `unbinary-${randomUUID()}`);

export function removeFolder(folder) {
  // On Windows, another program such as an antivirus can have a file open for a moment.
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}

// Calls `use(folder)` with a folder that only this user can read, and deletes it at the end.
export async function withFolder(use) {
  const folder = temporaryPath();
  mkdirSync(folder, { mode: 0o700 });
  try {
    return await use(folder);
  } finally {
    removeFolder(folder);
  }
}
