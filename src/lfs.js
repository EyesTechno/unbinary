import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { join, resolve } from "node:path";

const POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([\da-f]{64})\nsize \d+\n$/;
// The most that Git LFS allows.
const POINTER_BYTES = 1024;

// Git LFS keeps a short text in git, with the checksum of the real file. Returns the path of the real one
// if it is in this computer, and the same path if not. It never downloads. `folder` is one in the repository, and
// `allows(path)` says if it can read there.
export function followPointer(path, folder = process.cwd(), allows = () => true) {
  const [, id] = POINTER.exec(readStart(path)) ?? [];
  if (!id) return path;
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r?\n$/, "");
  let common;
  try {
    common = resolve(folder, git("rev-parse", "--git-common-dir"));
  } catch {
    return path;
  }
  let storage = "lfs";
  try {
    storage = git("config", "--type=path", "lfs.storage") || storage;
  } catch {
    // Not set, as usual.
  }
  const object = join(resolve(common, storage), "objects", id.slice(0, 2), id.slice(2, 4), id);
  return existsSync(object) && allows(object) ? object : path;
}

function readStart(path) {
  const buffer = Buffer.alloc(POINTER_BYTES);
  const file = openSync(path, "r");
  try {
    return buffer.toString("latin1", 0, readSync(file, buffer));
  } finally {
    closeSync(file);
  }
}
