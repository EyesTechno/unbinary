import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Zip } from "./zip.js";

// What a format gets to read.
export class File {
  #zip;
  #folder;

  constructor(bytes, folder) {
    this.bytes = bytes;
    this.#folder = folder;
  }

  get zip() {
    return (this.#zip ??= new Zip(this.bytes));
  }

  // Writes bytes to a private file, for readers that need one. It is deleted afterwards.
  saveCopy(bytes) {
    mkdirSync(this.#folder, { mode: 0o700 });
    const path = join(this.#folder, "copy");
    writeFileSync(path, bytes, { mode: 0o600 });
    return path;
  }
}
