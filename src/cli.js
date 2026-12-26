import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { parseArgs } from "node:util";
import { compare } from "./compare.js";
import { convert } from "./convert.js";
import { loadFormats } from "./formats.js";
import { NotARepository, openRepository } from "./repository.js";

const HELP = `Readable git diff for Word, Excel, SQLite and property list files.

  unbinary setup                 Turn it on for the git repository in this folder
  unbinary remove                Turn it off again
  unbinary status                Say if it is on, for which files, and if it works
  unbinary show <file>           Print a file the way git diff will see it
  unbinary compare <old> <new>   Show the diff of two files, in a repository or not

Options:
  --dry-run     With setup, only show what it would write
  --word-diff   With compare, mark just the words that changed
  --help        Show this help
`;

// How many files each command takes, and its options.
const COMMANDS = {
  setup: { files: 0, options: ["dry-run"] },
  remove: { files: 0, options: [] },
  status: { files: 0, options: [] },
  show: { files: 1, options: [] },
  compare: { files: 2, options: ["word-diff"] },
  // The one that git runs.
  textconv: { files: 1, options: [] },
};

// Returns the exit code: 0 if all went well, 1 if the file could not be read and 2 for other problems.
// For status, 1 means that it is off or needs a new setup. For compare, 1 means that the files are different, as in diff.
export async function main(args, stdout, stderr, folder = process.cwd()) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        "dry-run": { type: "boolean" },
        "word-diff": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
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
  const expected = Object.hasOwn(COMMANDS, command) && COMMANDS[command];
  if (files.length !== expected.files || Object.keys(values).some((name) => !expected.options.includes(name))) {
    stderr.write(HELP);
    return 2;
  }

  try {
    if (command === "setup") return await setUp(folder, values["dry-run"], stdout);
    if (command === "remove") return remove(folder, stdout);
    if (command === "status") return showStatus(folder, stdout);
    if (command === "compare") return (await compare(files, { wordDiff: values["word-diff"] }, stdout)) ? 1 : 0;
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

function showStatus(folder, stdout) {
  const repository = openRepository(folder);
  const status = repository.status();
  if (!status) {
    stdout.write('It is off in this repository. To turn it on, use "setup".\n');
    return 1;
  }
  const { patterns, node, isCurrent } = status;
  // The same choice as in textconv.sh.
  const version = readVersion(node);
  const other = version ? undefined : readVersion("node");
  const nodeLine = version
    ? `${node} ${version}`
    : `${node || "the one of setup"} is not there. ${other ? `It uses "node" instead, ${other}` : "There is no other"}`;
  const works = isSupported(version ?? other);
  stdout.write(
    [
      `It is on in this repository, for ${patterns.join(" ")}`,
      `Program: ${repository.program}, ${isCurrent ? "the same as this one" : "not the same version as this one"}`,
      `Node.js: ${nodeLine}${works ? "" : ". It needs 22.13 or later"}`,
      ...(isCurrent && works ? [] : ['To update it, use "setup" again.']),
      "",
    ].join("\n"),
  );
  return isCurrent && works ? 0 : 1;
}

const readVersion = (node) =>
  (node && spawnSync(node, ["--version"], { encoding: "utf8", windowsHide: true }).stdout?.trim()) || undefined;

function isSupported(version) {
  const [major, minor] = (version ?? "v0.0").slice(1).split(".").map(Number);
  return major > 22 || (major === 22 && minor >= 13);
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
