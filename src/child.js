import { readFileSync, statSync } from "node:fs";
import { File } from "./file.js";
import { loadFormats } from "./formats.js";
import { LIMITS, Unreadable } from "./limits.js";
import { escapeUnsafe, toText } from "./text.js";

// The program that convert.js starts for each file. Prints the text, or the reason if there is none.
const { path, folder, limits } = JSON.parse(process.argv[2]);
Object.assign(LIMITS, limits);

try {
  if (statSync(path).size > LIMITS.fileBytes) throw new Unreadable("it is too large");
  process.stdout.write(toText(new File(readFileSync(path), folder), await loadFormats()));
} catch (error) {
  process.exitCode = 1;
  // The reason can have names from the file.
  if (error instanceof Unreadable) process.stdout.write(escapeUnsafe(error.message));
}
