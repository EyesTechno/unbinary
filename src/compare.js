import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { convert } from "./convert.js";
import { TITLE_PATTERN } from "./repository.js";

// Shows the diff of two files, which do not have to be in a repository. Returns true if they are different.
export async function compare(paths, { wordDiff }, stdout) {
  const texts = await Promise.all(paths.map(async (path) => (await convert(path)).text));
  const folder = join(tmpdir(), `unbinary-${randomUUID()}`);
  mkdirSync(folder, { mode: 0o700 });
  try {
    // The names that git shows: a/<name> and b/<name>.
    const names = paths.map((path, side) => `${"ab"[side]}/${basename(resolve(path))}`);
    names.forEach((name, side) => {
      mkdirSync(join(folder, "ab"[side]));
      writeFileSync(join(folder, name), texts[side]);
    });
    writeFileSync(join(folder, "attributes"), "* diff=unbinary\n");
    return runDiff(folder, names, wordDiff, stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

function runDiff(folder, names, wordDiff, stdout) {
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

  // With a terminal, git adds colors and pages as usual.
  const isTerminal = stdout === process.stdout && stdout.isTTY;
  const { error, status, stdout: output, stderr } = spawnSync("git", args, {
    cwd: folder,
    env,
    stdio: ["inherit", isTerminal ? "inherit" : "pipe", "pipe"],
    maxBuffer: Infinity,
  });
  if (error) throw error;
  if (status !== 0 && status !== 1) throw new Error(`git diff failed: ${stderr}`);
  if (output) stdout.write(output);
  return status === 1;
}
