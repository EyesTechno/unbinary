import { Zip } from "./zip.js";

// What a format gets to read.
export class File {
  #zip;

  // `saveCopy(bytes)` writes bytes to a private file, for readers that need one, and returns its path.
  constructor(bytes, saveCopy) {
    this.bytes = bytes;
    this.saveCopy = saveCopy;
  }

  get zip() {
    this.#zip ??= new Zip(this.bytes);
    return this.#zip;
  }
}
