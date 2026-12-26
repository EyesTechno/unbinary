import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { diffTexts } from "./compare.js";
import { convert } from "./convert.js";
import { escapeUnsafe } from "./escape.js";
import { loadFormats } from "./formats.js";
import { LIMITS } from "./limits.js";
import { plainText } from "./text.js";

// GitHub drops a summary of more than 1 MiB.
const SIZES = { file: 100_000, total: 900_000 };

// The changes from `base` to HEAD in the files that unbinary knows, as Markdown for GitHub.
export async function summarize(folder, base, sizes = SIZES) {
  // In a container, the folder can belong to another user, and git would stop.
  const git = (args, options) =>
    execFileSync("git", ["-c", `safe.directory=${folder.replaceAll("\\", "/")}`, ...args], {
      cwd: folder,
      maxBuffer: Infinity,
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
  let commit;
  try {
    commit = git(["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`]).toString().trim();
  } catch {
    // The first commit of a repository has nothing before it, so all its files are new. With only a part of the
    // history, git cannot know.
    const isFirst = base === "HEAD^1" && !git(["rev-list", "--max-count=1", "--parents", "HEAD"]).toString().trim().includes(" ");
    const isPart = git(["rev-parse", "--is-shallow-repository"]).toString().trim() === "true";
    if (!isFirst || isPart) {
      throw new Error(`There is no commit ${base}. Use "fetch-depth: 2" in actions/checkout, or 0 for all commits.`);
    }
    commit = git(["hash-object", "-t", "tree", "--stdin"], { input: "", stdio: "pipe" }).toString().trim();
  }

  const extensions = new Set((await loadFormats()).flatMap((format) => format.extensions));
  const isKnown = ({ name }) => extensions.has(posix.extname(name).slice(1).toLowerCase());
  const changes = readChanges(git(["diff-tree", "-r", "-z", "-M", "--raw", "--no-abbrev", commit, "HEAD"]).toString());

  const sections = [];
  const left = [];
  let length = 0;
  for (const change of changes) {
    const sides = change.filter(Boolean);
    if (!sides.some(isKnown)) continue;
    const title = sides.map(({ name }) => name).filter((name, index, names) => names.indexOf(name) === index).join(" → ");
    if (length > sizes.total - sizes.file) {
      left.push(title);
      continue;
    }
    const texts = [];
    for (const side of change) texts.push(side && (await readBlob(git, side)));
    // GitHub already shows the changes of files that are text.
    if (texts.every((side) => !side || side.isPlain)) continue;
    const { isDifferent, output } = await diffTexts(texts);
    // A file that only has a new name.
    if (!isDifferent) continue;
    sections.push(formatSection(title, output, sizes.file));
    length += Buffer.byteLength(sections.at(-1));
  }
  const files = sections.length;
  if (left.length > 0) {
    sections.push(`<p>There was no room for ${left.length} more. Use <code>git diff</code> with unbinary to see them.</p>\n`);
  }
  return { files, markdown: sections.join("\n") };
}

// Reads the output of `git diff-tree --raw -z` as pairs of { name, id }. A side is undefined if there is no file.
function readChanges(output) {
  const fields = output.split("\0");
  const changes = [];
  for (let at = 0; at + 1 < fields.length; ) {
    const [oldMode, newMode, oldId, newId, status] = fields[at++].slice(1).split(" ");
    const oldName = fields[at++];
    const newName = /^[RC]/.test(status) ? fields[at++] : oldName;
    // Not links or submodules, only files.
    const side = (mode, name, id) => (mode.startsWith("100") ? { name, id } : undefined);
    changes.push([side(oldMode, oldName, oldId), side(newMode, newName, newId)]);
  }
  return changes;
}

// The text of a file in git, as a side for diffTexts. `options` are the ones of convert.
export async function readBlob(git, { name, id }, options) {
  const folder = join(tmpdir(), `unbinary-${randomUUID()}`);
  mkdirSync(folder, { mode: 0o700 });
  try {
    const path = join(folder, "blob");
    const file = openSync(path, "w", 0o600);
    try {
      git(["cat-file", "blob", id], { stdio: ["ignore", file, "pipe"] });
    } finally {
      closeSync(file);
    }
    const { text } = await convert(path, {}, options);
    const isPlain = statSync(path).size <= LIMITS.fileBytes && plainText(readFileSync(path)) === text;
    // Only the last part of the name, because it is used to write a file.
    return { name: posix.basename(name).replaceAll("\\", "_"), text, isPlain };
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

function formatSection(title, diff, size) {
  let shown = diff.toString();
  let note = "";
  if (diff.length > size) {
    shown = diff.toString("utf8", 0, diff.lastIndexOf("\n", size - 1) + 1 || size);
    note = "\n<p>This is only the start. Use <code>git diff</code> with unbinary to see the rest.</p>\n";
  }
  // Longer than any in the text, so the text cannot end the block and add its own Markdown.
  const longest = Math.max(2, ...(shown.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const fence = "`".repeat(longest + 1);
  const end = shown.endsWith("\n") ? "" : "\n";
  return `<h3><code>${escapeHtml(escapeUnsafe(title))}</code></h3>\n\n${fence}diff\n${shown}${end}${fence}\n${note}`;
}

const escapeHtml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
