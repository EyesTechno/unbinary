// Reads a file with the code of the page, away from the Buffer of Node.js: child.js <code> <file> <limits>
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [code, file, limits] = process.argv.slice(2);
const bytes = readFileSync(file);
delete globalThis.Buffer;
await import(pathToFileURL(code).href);
process.stdout.write(JSON.stringify(globalThis.read(bytes, JSON.parse(limits))));
