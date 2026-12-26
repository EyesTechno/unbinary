import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
  const git = runGitIn(folder);
  let common;
  try {
    common = resolve(folder, git("rev-parse", "--git-common-dir"));
  } catch (error) {
    if (error.code === "ENOENT") throw new NotARepository("Git is not installed.");
    // Git does not trust a repository of another user, and says how to change it.
    if (error.stderr?.includes("safe.directory")) throw error;
    throw new NotARepository("This folder is not in a git repository.");
  }
  return openPlace({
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
  const git = runGitIn(folder);
  // The settings that git uses in every repository can also be in other files that the one of the user includes, or in
  // the ones of the system. So this reads them all, from a place that is not in a repository.
  const env = { ...process.env };
  delete env.GIT_DIR;
  const readSetting = (...args) => runGitIn(parse(homedir()).root, env)("config", ...args);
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
  return openPlace({
    git,
    scope: "--global",
    program,
    attributes,
    config: "git config --global",
    script,
    setsWindows: current === undefined || current === `sh ${script}`,
  });
}

const runGitIn = (folder, env = process.env) => (...args) =>
  execFileSync("git", args, { cwd: folder, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r?\n$/, "");

// Where setup writes: the copy of the program, the settings and the list of files.
function openPlace({ git, scope, program, attributes, config, script, setsWindows = false }) {
  const settings = {
    [`${SECTION}.textconv`]: `sh ${script}`,
    [`${SECTION}.xfuncname`]: TITLE_PATTERN,
    ...(setsWindows && { [WINDOWS_SETTING]: `sh ${script}` }),
  };

  const hasSettings = (name) => {
    try {
      git("config", scope, "--get-regexp", `^${name.replaceAll(".", "\\.")}(\\.|$)`);
      return true;
    } catch {
      return false;
    }
  };

  return {
    // What setup writes, to show it.
    describe(extensions, only) {
      const values = Object.entries(settings).map(([name, value]) => `  ${name} = ${value}`);
      const lines = attributeLines(extensions, only).map((line) => `  ${line}`);
      return [`${program}`, "  a copy of this program", config, ...values, attributes, ...lines];
    },

    // The attributes go last, because they are what makes git use the rest.
    setUp(extensions, only) {
      const { before, after } = readAttributes(attributes);
      replaceProgram(program);
      for (const [name, value] of Object.entries(settings)) git("config", scope, "--replace-all", name, value);

      const separator = before && !before.endsWith("\n") ? "\n" : "";
      mkdirSync(dirname(attributes), { recursive: true });
      writeFileSync(attributes, `${before}${separator}${START}${attributeLines(extensions, only).join("\n")}\n${END}${after}`, "latin1");
    },

    // What git uses now, or undefined if it is not set up.
    status() {
      const { found, lines } = readAttributes(attributes);
      if (!found || !hasSettings(SECTION)) return undefined;
      const path = join(program, "bin", "node-path");
      return {
        extensions: lines.filter((line) => line !== ONLY).map(readExtension),
        only: lines.includes(ONLY),
        node: existsSync(path) ? readFileSync(path, "utf8").trim() : "",
        isCurrent: hasSameFiles(PROGRAM, program),
      };
    },

    // Returns false if there was nothing to remove.
    remove() {
      const { before, after, found } = readAttributes(attributes);
      const wasSetUp = hasSettings(SECTION);
      if (!found && !wasSetUp && !existsSync(program)) return false;
      // A link stays, because the file that it goes to can be in a repository of settings.
      if (found && before + after === "" && !lstatSync(attributes).isSymbolicLink()) rmSync(attributes);
      else if (found) writeFileSync(attributes, before + after, "latin1");
      if (wasSetUp) git("config", scope, "--remove-section", SECTION);
      if (setsWindows && hasSettings(WINDOWS_SETTING)) git("config", scope, "--unset-all", WINDOWS_SETTING);
      rmSync(program, { recursive: true, force: true });
      return true;
    },

    program,
  };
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

const readExtension = (line) => line.split(" ")[0].slice(2).replace(/\[(.).\]/g, "$1");

// What is around the lines that setup added. As latin1, which keeps every byte, because names can be in any encoding.
// People and their editors can change the file, so a line that is not one of setup always stays.
function readAttributes(path) {
  const [before, after, lines] = [[], [], []];
  let found = false;
  let isInside = false;
  for (const line of (existsSync(path) ? readFileSync(path, "latin1") : "").match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const text = line.trimEnd();
    if (text === START.trimEnd()) found = isInside = true;
    else if (isInside && text === END.trimEnd()) isInside = false;
    else if (isInside && (text === ONLY || /^\*\.\S+ diff=unbinary$/.test(text))) lines.push(text);
    else (found ? after : before).push(line);
  }
  return { before: before.join(""), after: after.join(""), found, lines };
}

// If the copy has the same files as the program that runs.
function hasSameFiles(from, to) {
  const listFiles = (folder) =>
    COPIED.flatMap((name) => {
      const path = join(folder, name);
      if (!existsSync(path)) return [];
      if (!statSync(path).isDirectory()) return [name];
      return readdirSync(path).map((file) => join(name, file));
    }).filter((name) => name !== join("bin", "node-path")).sort();
  const names = listFiles(from);
  return (
    names.join("\n") === listFiles(to).join("\n") &&
    names.every((name) => readFileSync(join(from, name)).equals(readFileSync(join(to, name))))
  );
}
