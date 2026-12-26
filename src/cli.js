import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { parseArgs } from "node:util";
import { compare } from "./compare.js";
import { convert } from "./convert.js";
import { loadFormats } from "./formats.js";
import { isSupported } from "./node.js";
import { NotARepository, openGlobal, openRepository } from "./repository.js";

const HELP = `Readable git diff for Office files, PDFs, databases and other files that git calls binary.

  unbinary setup                 Turn it on for the git repository in this folder
  unbinary remove                Turn it off again
  unbinary status                Say if it is on, for which files, and if it works
  unbinary show <file>           Print a file the way git diff will see it
  unbinary compare <old> <new>   Show the diff of two files, in a repository or not
  unbinary mcp [folder...]       Start an MCP server that reads files in this folder, or in others

Options:
  --global           With setup, remove and status: for all your repositories
  --only docx,xlsx   With setup, only for files with these extensions
  --dry-run          With setup, only show what it would write
  --word-diff        With compare, mark just the words that changed
  --help             Show this help
`;

// How many files each command takes, and its options.
const COMMANDS = {
  setup: { files: 0, options: ["dry-run", "global", "only"] },
  remove: { files: 0, options: ["global"] },
  status: { files: 0, options: ["global"] },
  show: { files: 1, options: [] },
  compare: { files: 2, options: ["word-diff"] },
  mcp: { options: [] },
  // The one that git runs.
  textconv: { files: 1, options: [] },
};

const OPTIONS = {
  "dry-run": { type: "boolean" },
  global: { type: "boolean" },
  only: { type: "string" },
  "word-diff": { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

// Returns the exit code: 0 if all went well, 1 if the file could not be read and 2 for other problems.
// For status, 1 means that it is off or needs a new setup. For compare, 1 means that the files are different, as in
// diff.
export async function main(args, stdout, stderr, folder = process.cwd()) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: OPTIONS });
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 2;
  }

  const { values, positionals } = parsed;
  const [command, ...files] = positionals;
  if (values.help || !command) {
    stdout.write(HELP);
    return 0;
  }
  if (!isRightUse(command, files, values)) {
    stderr.write(HELP);
    return 2;
  }

  try {
    return await run(command, { files, values, stdout, folder });
  } catch (error) {
    stderr.write(`${explain(error)}\n`);
    return 2;
  }
}

function isRightUse(command, files, values) {
  if (!Object.hasOwn(COMMANDS, command)) return false;
  const expected = COMMANDS[command];
  const hasRightFiles = expected.files === undefined || expected.files === files.length;
  return hasRightFiles && Object.keys(values).every((name) => expected.options.includes(name));
}

async function run(command, { files, values, stdout, folder }) {
  switch (command) {
    case "setup":
      return setUp(folder, values, stdout);
    case "remove":
      return remove(folder, values, stdout);
    case "status":
      return showStatus(folder, values, stdout);
    case "compare":
      return (await compare(files, { wordDiff: values["word-diff"] }, stdout)) ? 1 : 0;
    case "mcp":
      return startServer(files.length > 0 ? files : [folder], stdout);
    case "textconv":
      writeAll(1, (await convert(files[0])).text);
      return 0;
    default:
      return show(files[0], stdout);
  }
}

async function startServer(folders, stdout) {
  // Only here, because git runs this program for each file.
  const { serve } = await import("./mcp.js");
  await serve(folders, process.stdin, stdout);
  return 0;
}

async function show(file, stdout) {
  const { text, problem } = await convert(file);
  stdout.write(text);
  return problem ? 1 : 0;
}

function explain(error) {
  if (error instanceof NotARepository || error instanceof WrongUse || error.syscall) return error.message;
  // From git, for example if it cannot write its settings.
  if (typeof error.stderr === "string" && error.stderr) return error.stderr.trim();
  return error.stack;
}

async function setUp(folder, { "dry-run": dryRun, global, only }, stdout) {
  const all = (await loadFormats()).flatMap((format) => format.extensions);
  const extensions = only === undefined ? all : chooseExtensions(only, all);
  const isPartial = only !== undefined;
  const place = global ? openGlobal(folder) : openRepository(folder);
  if (!dryRun) place.setUp(extensions, isPartial);
  const lines = place.describe(extensions, isPartial);
  stdout.write(`${dryRun ? "It would write" : "Written"}:\n\n${lines.join("\n")}\n\n`);
  if (!dryRun) {
    stdout.write(`git diff now reads these files in ${nameOf(global)}.\n`);
    stdout.write(`To undo it, use "remove${global ? " --global" : ""}" in place of "setup".\n`);
  }
  return 0;
}

const nameOf = (global) => (global ? "all your repositories" : "this repository");

class WrongUse extends Error {}

// Reads a list such as "docx,xlsx" or ".docx, .XLSX".
function chooseExtensions(list, all) {
  const chosen = list
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((name) => name.replace(/^\*?\./, "").toLowerCase());
  const unknown = chosen.filter((name) => !all.includes(name));
  if (chosen.length === 0 || unknown.length > 0) {
    const problem = unknown.length > 0 ? `unbinary does not read ${unknown.join(", ")}.` : "--only needs a list.";
    throw new WrongUse(`${problem} It reads ${all.join(", ")}.`);
  }
  return all.filter((name) => chosen.includes(name));
}

function remove(folder, { global }, stdout) {
  const removed = (global ? openGlobal(folder) : openRepository(folder)).remove();
  stdout.write(removed ? "Removed. git diff is as it was before.\n" : "There was nothing to remove.\n");
  return 0;
}

function showStatus(folder, values, stdout) {
  let { global } = values;
  let place = global ? openGlobal(folder) : openRepository(folder);
  let status = place.status();
  if (!status && !global) {
    global = true;
    place = openGlobal(folder);
    status = place.status();
  }
  if (!status) {
    const setup = values.global ? "setup --global" : "setup";
    stdout.write(`It is off in ${nameOf(values.global)}. To turn it on, use "${setup}".\n`);
    return 1;
  }

  const { extensions, only, isCurrent } = status;
  const node = describeNode(status.node);
  const setup = `setup${global ? " --global" : ""}${only ? ` --only ${extensions.join(",")}` : ""}`;
  const lines = [
    `It is on in ${nameOf(global)}, for ${extensions.map((extension) => `*.${extension}`).join(" ")}`,
    `Program: ${place.program}, ${isCurrent ? "the same as this one" : "not the same version as this one"}`,
    `Node.js: ${node.text}${node.isGood ? "" : ". It needs 22.13 or later"}`,
  ];
  const isReady = isCurrent && node.isGood;
  if (!isReady) lines.push(`To update it, use "${setup}" again.`);
  stdout.write(`${lines.join("\n")}\n`);
  return isReady ? 0 : 1;
}

// The Node.js that git will use, with the same choice as in textconv.sh.
function describeNode(node) {
  const version = readVersion(node);
  if (version) return { text: `${node} ${version}`, isGood: isSupported(version) };
  const other = readVersion("node");
  const instead = other ? `It uses "node" instead, ${other}` : "There is no other";
  return { text: `${node || "the one of setup"} is not there. ${instead}`, isGood: isSupported(other) };
}

const readVersion = (node) =>
  (node && spawnSync(node, ["--version"], { encoding: "utf8", windowsHide: true }).stdout?.trim()) || undefined;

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
