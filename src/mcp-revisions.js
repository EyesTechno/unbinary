import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { checkSize, Refused } from "./mcp-folders.js";
import { readBlob } from "./summary.js";

const GIT_SECONDS = 30;

// A file as it was in a commit, as one side of a diff, or undefined if it is not in it. `options` are the ones of
// convert.
export async function readRevision(folders, path, revision, options) {
  const { folder, name } = folders.split(path);
  const git = (args, more) =>
    execFileSync("git", args, {
      cwd: folder,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: Infinity,
      timeout: GIT_SECONDS * 1000,
      windowsHide: true,
      ...more,
    });
  checkRepository(folders, git, folder, path);
  const id = findBlob(git, name, path, revision);
  if (!id) return undefined;
  checkSize(path, sizeOf(git, id, path, revision));
  return readBlob(git, { name, id }, { ...options, folder });
}

// A file called .git can point to any other repository.
function checkRepository(folders, git, folder, path) {
  let places;
  try {
    const output = git(["rev-parse", "--git-dir", "--git-common-dir"]).toString().trimEnd();
    places = output.split(/\r?\n/).map((place) => resolve(folder, place));
  } catch (error) {
    if (error.code === "ENOENT") throw new Refused("Git is not installed.");
    // Git does not trust a repository of another user, and says how to change it.
    const reason = error.stderr?.toString() ?? "";
    throw new Refused(reason.includes("safe.directory") ? reason.trim() : `${path} is not in a git repository.`);
  }
  for (const place of [...places, join(places[1], "objects")]) {
    if (folders.allows(place)) continue;
    throw new Refused(
      `The git repository of ${path} is in ${place}, outside the folders of this server. ` +
        `To use it, start the server with that folder too.`,
    );
  }
}

// The id of the content of a file, or undefined if it is not in the commit.
function findBlob(git, name, path, revision) {
  let commit;
  try {
    commit = git(["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`])
      .toString()
      .trim();
  } catch {
    throw new Refused(`There is no commit ${revision} in the repository of ${path}. It never downloads any.`);
  }
  const [entry] = git(["ls-tree", "-z", commit, "--", `./${name}`])
    .toString()
    .split("\0");
  if (!entry) return undefined;
  // "100644 blob <id>", a tab and the name.
  const [mode, , id] = entry.split("\t")[0].split(" ");
  if (!mode.startsWith("100")) {
    throw new Refused(`${path} is not a file in ${revision}, but a folder, a link or a submodule.`);
  }
  return id;
}

function sizeOf(git, id, path, revision) {
  try {
    return Number(git(["cat-file", "-s", id]));
  } catch {
    throw new Refused(
      `The content of ${path} in ${revision} is not on this computer, and this server never downloads it.`,
    );
  }
}
