import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROGRAM = fileURLToPath(new URL("../", import.meta.url));
const COPIED = ["bin", "formats", "src", "package.json", "LICENSE"];
const START = "# unbinary: start\n";
const END = "# unbinary: end\n";
const ONLY = "# setup --only";
const SECTION = "diff.unbinary";

// The lines that git repeats after each "@@", here the name of the sheet, table or section.
export const TITLE_PATTERN = "^== .*";

// Found again on each run, so it still works if the repository moves, and in every worktree.
const SETTINGS = {
  [`${SECTION}.textconv`]: 'sh "$(git rev-parse --git-common-dir)/unbinary/bin/textconv.sh"',
  [`${SECTION}.xfuncname`]: TITLE_PATTERN,
};

export class NotARepository extends Error {}

// `git` runs in `folder`. Everything it writes is inside the .git of that repository.
export function openRepository(folder) {
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  let common;
  try {
    common = resolve(folder, git("rev-parse", "--git-common-dir").replace(/\r?\n$/, ""));
  } catch (error) {
    throw new NotARepository(error.code === "ENOENT" ? "Git is not installed." : "This folder is not in a git repository.");
  }
  const program = join(common, "unbinary");
  const attributes = join(common, "info", "attributes");
  const config = join(common, "config");

  const isSetUp = () => {
    try {
      git("config", "--local", "--get-regexp", "^diff\\.unbinary\\.");
      return true;
    } catch {
      return false;
    }
  };

  return {
    // What setup writes, to show it.
    describe(extensions, only) {
      const settings = Object.entries(SETTINGS).map(([name, value]) => `  ${name} = ${value}`);
      const lines = attributeLines(extensions, only).map((line) => `  ${line}`);
      return [`${program}`, "  a copy of this program", config, ...settings, attributes, ...lines];
    },

    // The attributes go last, because they are what makes git use the rest.
    setUp(extensions, only) {
      const { before, after } = readAttributes(attributes);
      rmSync(program, { recursive: true, force: true });
      for (const name of COPIED) cpSync(join(PROGRAM, name), join(program, name), { recursive: true });
      writeFileSync(join(program, "bin", "node-path"), `${process.execPath.replaceAll("\\", "/")}\n`);
      for (const [name, value] of Object.entries(SETTINGS)) git("config", "--local", "--replace-all", name, value);

      const separator = before && !before.endsWith("\n") ? "\n" : "";
      mkdirSync(dirname(attributes), { recursive: true });
      writeFileSync(attributes, `${before}${separator}${START}${attributeLines(extensions, only).join("\n")}\n${END}${after}`);
    },

    // What git uses now, or undefined if it is not set up.
    status() {
      const { found, lines } = readAttributes(attributes);
      if (!found || !isSetUp()) return undefined;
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
      const wasSetUp = isSetUp();
      if (!found && !wasSetUp && !existsSync(program)) return false;
      if (found && before + after === "") rmSync(attributes);
      else if (found) writeFileSync(attributes, before + after);
      if (wasSetUp) git("config", "--local", "--remove-section", SECTION);
      rmSync(program, { recursive: true, force: true });
      return true;
    },

    program,
    config,
    attributes,
  };
}

// The comment is for `status`, because a short list can also be the one of an older version.
const attributeLines = (extensions, only) => [
  ...(only ? [ONLY] : []),
  ...extensions.map((extension) => `*.${anyCase(extension)} diff=unbinary`),
];

// On Linux, attributes tell REPORT.DOCX from report.docx.
const anyCase = (extension) => extension.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);

const readExtension = (line) => line.split(" ")[0].slice(2).replace(/\[(.).\]/g, "$1");

// What is around the lines that setup added.
function readAttributes(path) {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const start = text.indexOf(START);
  const end = text.indexOf(END, start);
  if (start === -1 || end === -1) return { before: text, after: "", found: false, lines: [] };
  const lines = text.slice(start + START.length, end).split("\n").filter(Boolean);
  return { before: text.slice(0, start), after: text.slice(end + END.length), found: true, lines };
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
