import { writeSync } from "node:fs";
import { parseArgs } from "node:util";
import { convert } from "./convert.js";
import { loadFormats } from "./formats.js";
import { NotARepository, openRepository } from "./repository.js";

const HELP = `Readable git diff for Word, Excel, SQLite and property list files.

  unbinary setup         Turn it on for the git repository in this folder
  unbinary remove        Turn it off again
  unbinary show <file>   Print a file the way git diff will see it

Options:
  --dry-run   With setup, only show what it would write
  --help      Show this help
`;

// Returns the exit code: 0 if all went well, 1 if the file could not be read and 2 for other problems.
export async function main(args, stdout, stderr, folder = process.cwd()) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    }));
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 2;
  }

  const [command, ...files] = positionals;
  if (values.help || !command) {
    stdout.write(HELP);
    return 0;
  }
  const expected = { setup: 0, remove: 0, show: 1, textconv: 1 }[command];
  if (files.length !== expected || (values["dry-run"] && command !== "setup")) {
    stderr.write(HELP);
    return 2;
  }

  try {
    if (command === "setup") return await setUp(folder, values["dry-run"], stdout);
    if (command === "remove") return remove(folder, stdout);
    const { text, problem } = await convert(files[0]);
    if (command === "textconv") {
      writeAll(1, text);
      return 0;
    }
    stdout.write(text);
    return problem ? 1 : 0;
  } catch (error) {
    stderr.write(`${error instanceof NotARepository || error.syscall ? error.message : error.stack}\n`);
    return 2;
  }
}

async function setUp(folder, dryRun, stdout) {
  const formats = await loadFormats();
  const repository = openRepository(folder);
  if (!dryRun) repository.setUp(formats);
  const titles = formats.map(({ title }) => title).join(", ");
  stdout.write(`${dryRun ? "It would write" : "Written"}:\n\n${repository.describe(formats).join("\n")}\n\n`);
  if (!dryRun) stdout.write(`git diff now reads these files in this repository: ${titles}.\nTo undo it, use "remove" in place of "setup".\n`);
  return 0;
}

function remove(folder, stdout) {
  const repository = openRepository(folder);
  const removed = repository.remove();
  stdout.write(removed ? "Removed. git diff is as it was before.\n" : "There was nothing to remove.\n");
  return 0;
}

// Git waits for all the text, so write it before the program ends.
function writeAll(file, text) {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; ) {
    try {
      at += writeSync(file, bytes, at);
    } catch (error) {
      if (error.code !== "EAGAIN") throw error;
    }
  }
}
