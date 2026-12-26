// For browser.js: the same as node:fs, with the Buffer of the page.
import { readFileSync as read } from "node:fs";

export { mkdirSync, statSync, writeFileSync } from "node:fs";
export const readFileSync = (path) => new Buffer(read(path));
