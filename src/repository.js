import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gitIn } from "./git.js";

const PROGRAM = fileURLToPath(new URL("../", import.meta.url));
const COPIED = ["bin", "formats", "src", "package.json", "LICENSE"];
const START = "# unbinary: start\n";
const END = "# unbinary: end\n";
const ONLY = "# setup --only";
const SECTION = "diff.unbinary";
// Many .gitattributes files have "*.docx diff=astextplain", which only Git for Windows defines.
const WINDOWS_SETTING = "diff.astextplain.textconv";

// The lines that git repeats after each "@@", here the name of the sheet, table or section.
export const TITLE_PATTERN = "^== .*";

export class NotARepository extends Error {}

// Everything it writes is inside the .git of the repository of this folder.
export function openRepository(folder) {
  const git = gitIn(folder);
  let common;
  try {
    common = resolve(folder, git("rev-parse", "--git-common-dir"));
  } catch (error) {
    if (error.code === "ENOENT") throw new NotARepository("Git is not installed.");
    // Git does not trust a repository of another user, and says how to change it.
    if (error.stderr?.includes("safe.directory")) throw error;
    throw new NotARepository("This folder is not in a git repository.");
  }
  return new Place({
    git,
    scope: "--local",
    program: join(common, "unbinary"),
    attributes: join(common, "info", "attributes"),
    config: join(common, "config"),
    // Found again on each run, so it still works if the repository moves, and in every worktree.
    script: '"$(git rev-parse --git-common-dir)/unbinary/bin/textconv.sh"',
  });
}

// For all the repositories of the user.
export function openGlobal(folder) {
  const git = gitIn(folder);
  // The settings that git uses in every repository can also be in other files that the one of the user includes, or in
  // the ones of the system. So this reads them all, from a place that is not in a repository.
  const env = { ...process.env };
  delete env.GIT_DIR;
  const gitOutside = gitIn(parse(homedir()).root, { env });
  const readSetting = (...args) => gitOutside("config", ...args);
  // Git knows better than Node.js where the home folder is, above all on Windows.
  const findPath = (name, usual) => resolve(homedir(), readSetting("--type=path", "--default", usual, "--get", name));
  let program;
  let attributes;
  try {
    const { XDG_CONFIG_HOME, XDG_DATA_HOME } = process.env;
    program = join(findPath("unbinary.none", XDG_DATA_HOME || "~/.local/share"), "unbinary");
    attributes = findPath("core.attributesFile", `${XDG_CONFIG_HOME || "~/.config"}/git/attributes`);
  } catch (error) {
    throw error.code === "ENOENT" ? new NotARepository("Git is not installed.") : error;
  }
  const path = join(program, "bin", "textconv.sh").replaceAll("\\", "/");
  const script = `'${path.replaceAll("'", "'\\''")}'`;
  let current;
  try {
    current = readSetting("--get", WINDOWS_SETTING);
  } catch {
    // Not set, as usual.
  }
  return new Place({
    git,
    scope: "--global",
    program,
    attributes,
    config: "git config --global",
    script,
    setsWindows: current === undefined || current === `sh ${script}`,
  });
}

// Where setup writes: the copy of the program, the settings and the list of files.
class Place {
  #git;
  #scope;
  #attributes;
  #config;
  #setsWindows;
  // The settings of git, with their values.
  #settings;

  constructor({ git, scope, program, attributes, config, script, setsWindows = false }) {
    this.program = program;
    this.#git = git;
    this.#scope = scope;
    this.#attributes = attributes;
    this.#config = config;
    this.#setsWindows = setsWindows;
    this.#settings = {
      [`${SECTION}.textconv`]: `sh ${script}`,
      [`${SECTION}.xfuncname`]: TITLE_PATTERN,
      ...(setsWindows && { [WINDOWS_SETTING]: `sh ${script}` }),
    };
  }

  // What setup writes, to show it.
  describe(extensions, only) {
    const values = Object.entries(this.#settings).map(([name, value]) => `  ${name} = ${value}`);
    const lines = attributeLines(extensions, only).map((line) => `  ${line}`);
    return [this.program, "  a copy of this program", this.#config, ...values, this.#attributes, ...lines];
  }

  // The attributes go last, because they are what makes git use the rest.
  setUp(extensions, only) {
    const { before, after } = readAttributes(this.#attributes);
    replaceProgram(this.program);
    for (const [name, value] of Object.entries(this.#settings)) this.#configure("--replace-all", name, value);

    const separator = before && !before.endsWith("\n") ? "\n" : "";
    const lines = `${attributeLines(extensions, only).join("\n")}\n`;
    mkdirSync(dirname(this.#attributes), { recursive: true });
    writeFileSync(this.#attributes, `${before}${separator}${START}${lines}${END}${after}`, "latin1");
  }

  // What git uses now, or undefined if it is not set up.
  status() {
    const { found, lines } = readAttributes(this.#attributes);
    if (!found || !this.#hasSettings(SECTION)) return undefined;
    const path = join(this.program, "bin", "node-path");
    return {
      extensions: lines.filter((line) => line !== ONLY).map(readExtension),
      only: lines.includes(ONLY),
      node: existsSync(path) ? readFileSync(path, "utf8").trim() : "",
      isCurrent: hasSameFiles(PROGRAM, this.program),
    };
  }

  // Returns false if there was nothing to remove.
  remove() {
    const { before, after, found } = readAttributes(this.#attributes);
    const wasSetUp = this.#hasSettings(SECTION);
    if (!found && !wasSetUp && !existsSync(this.program)) return false;
    // A link stays, because the file that it goes to can be in a repository of settings.
    if (found && before + after === "" && !lstatSync(this.#attributes).isSymbolicLink()) rmSync(this.#attributes);
    else if (found) writeFileSync(this.#attributes, before + after, "latin1");
    if (wasSetUp) this.#configure("--remove-section", SECTION);
    if (this.#setsWindows && this.#hasSettings(WINDOWS_SETTING)) this.#configure("--unset-all", WINDOWS_SETTING);
    rmSync(this.program, { recursive: true, force: true });
    return true;
  }

  #configure(...args) {
    return this.#git("config", this.#scope, ...args);
  }

  #hasSettings(name) {
    try {
      this.#configure("--get-regexp", `^${name.replaceAll(".", "\\.")}(\\.|$)`);
      return true;
    } catch {
      return false;
    }
  }
}

// Git may be using the old copy, and it can be the one that runs now. So it stays until the new one is complete.
function replaceProgram(program) {
  const next = `${program}-${randomUUID()}`;
  try {
    for (const name of COPIED) cpSync(join(PROGRAM, name), join(next, name), { recursive: true });
    writeFileSync(join(next, "bin", "node-path"), `${process.execPath.replaceAll("\\", "/")}\n`);
    rmSync(program, { recursive: true, force: true });
    renameSync(next, program);
  } finally {
    rmSync(next, { recursive: true, force: true });
  }
}

// The comment is for `status`, because a short list can also be the one of an older version.
const attributeLines = (extensions, only) => [
  ...(only ? [ONLY] : []),
  ...extensions.map((extension) => `*.${anyCase(extension)} diff=unbinary`),
];

// On Linux, attributes tell REPORT.DOCX from report.docx.
const anyCase = (extension) => extension.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);

const readExtension = (line) =>
  line
    .split(" ")[0]
    .slice(2)
    .replace(/\[(.).\]/g, "$1");

// What is around the lines that setup added. As latin1, which keeps every byte, because names can be in any encoding.
// People and their editors can change the file, so a line that is not one of setup always stays.
function readAttributes(path) {
  const before = [];
  const after = [];
  const lines = [];
  let found = false;
  let isInside = false;
  const content = existsSync(path) ? readFileSync(path, "latin1") : "";
  for (const line of content.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const text = line.trimEnd();
    if (text === START.trimEnd()) {
      found = true;
      isInside = true;
    } else if (isInside && text === END.trimEnd()) isInside = false;
    else if (isInside && (text === ONLY || /^\*\.\S+ diff=unbinary$/.test(text))) lines.push(text);
    else (found ? after : before).push(line);
  }
  return { before: before.join(""), after: after.join(""), found, lines };
}

// The files that setup copies, except the one that it writes.
function listFiles(folder) {
  const names = COPIED.flatMap((name) => {
    const path = join(folder, name);
    if (!existsSync(path)) return [];
    if (!statSync(path).isDirectory()) return [name];
    return readdirSync(path).map((file) => join(name, file));
  });
  return names.filter((name) => name !== join("bin", "node-path")).sort();
}

// If the copy has the same files as the program that runs.
function hasSameFiles(from, to) {
  const names = listFiles(from);
  return (
    names.join("\n") === listFiles(to).join("\n") &&
    names.every((name) => readFileSync(join(from, name)).equals(readFileSync(join(to, name))))
  );
}
