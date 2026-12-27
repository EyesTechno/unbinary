// Prints a file as "unbinary show" does, but with everything where the file has it. So other programs, which do not join
// the lines of a paragraph, have the same text.
import { readFileSync } from "node:fs";
import { File } from "../src/file.js";
import { loadFormats } from "../src/formats.js";
import { toText } from "../src/text.js";

const formats = await loadFormats();
const inPlace = formats.map((format) => ({ ...format, lines: format.linesInPlace ?? format.lines }));
process.stdout.write(toText(new File(readFileSync(process.argv.at(-1))), inPlace));
