import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { buffer } from "node:stream/consumers";
import { convert } from "./convert.js";
import { TITLE_PATTERN } from "./repository.js";

// Shows the diff of two files, which do not have to be in a repository. Returns true if they are different.
// `options` are the ones of convert.
export async function compare(paths, { wordDiff, ...options }, stdout) {
  const sides = await Promise.all(
    paths.map(async (path) => ({ name: basename(resolve(path)), text: (await convert(path, {}, options)).text })),
  );
  // With a terminal, git adds colors and pages as usual.
  const isTerminal = stdout === process.stdout && stdout.isTTY;
  const { isDifferent, output } = await diffTexts(sides, { wordDiff, isTerminal, signal: options.signal });
  if (output) stdout.write(output);
  return isDifferent;
}

// Runs git diff on two { name, text }. One can be undefined, for a file that is new or deleted.
export async function diffTexts(sides, { wordDiff = false, isTerminal = false, signal } = {}) {
  const folder = join(tmpdir(), `unbinary-${randomUUID()}`);
  mkdirSync(folder, { mode: 0o700 });
  try {
    // The names that git shows: a/<name> and b/<name>.
    const names = sides.map((side, index) => {
      if (!side) return "/dev/null";
      const name = `${"ab"[index]}/${side.name}`;
      mkdirSync(join(folder, "ab"[index]));
      writeFileSync(join(folder, name), side.text);
      return name;
    });
    writeFileSync(join(folder, "attributes"), "* diff=unbinary\n");
    return await runDiff(folder, names, { wordDiff, isTerminal, signal });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function runDiff(folder, names, { wordDiff, isTerminal, signal }) {
  const settings = {
    "core.attributesFile": join(folder, "attributes"),
    "core.autocrlf": "false",
    "diff.unbinary.xfuncname": TITLE_PATTERN,
  };
  const args = Object.entries(settings).flatMap(([name, value]) => ["-c", `${name}=${value}`]);
  args.push("diff", "--no-index", "--no-prefix", ...(wordDiff ? ["--word-diff"] : []), "--", ...names);
  // The settings of a repository around the temporary folder, or of a git hook, are not for these files.
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: resolve(folder, "..") };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];

  // Only the pager reads the input, which can also be the one of a server.
  const stdio = isTerminal ? ["inherit", "inherit", "pipe"] : ["ignore", "pipe", "pipe"];
  const child = spawn("git", args, { cwd: folder, env, stdio, windowsHide: !isTerminal, signal, killSignal: "SIGKILL" });
  let error;
  const keep = (problem) => (error ??= problem);
  child.once("error", keep);
  const closed = new Promise((resolve) => child.once("close", resolve));
  const [stdout, stderr] = await Promise.all([child.stdout ?? [], child.stderr].map((stream) => buffer(stream).catch(keep)));
  const status = await closed;
  if (error) throw error;
  if (status !== 0 && status !== 1) throw new Error(`git diff failed: ${stderr}`);
  return { isDifferent: status === 1, output: stdout };
}
