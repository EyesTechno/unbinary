import { realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { LIMITS } from "./limits.js";

// A problem that the client can solve.
export class Refused extends Error {}

// The folders that the tools can read. Links are followed before the check, so they cannot lead outside.
export function openFolders(paths) {
  const names = paths.map((path) => resolve(path));
  const folders = names.map((name) => {
    if (!statSync(name).isDirectory()) throw Object.assign(new Error(`${name} is not a folder`), { syscall: "stat" });
    return realpathSync.native(name);
  });
  const isReal = (path) => folders.some((folder) => isInside(folder, path));

  function allows(path) {
    try {
      return isReal(realpathSync.native(path));
    } catch {
      return false;
    }
  }

  // The real path, or undefined if there is nothing there.
  function follow(path) {
    let real;
    try {
      real = realpathSync.native(path);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
      throw new Refused(`It cannot read ${path}: ${error.code}.`);
    }
    if (!isReal(real)) throw new Refused(`${path} is a link to a place outside the folders of this server.`);
    return real;
  }

  // Looks at the text of the path first, because on Windows just asking for a path can connect to another computer.
  // On other systems, a path can also come in through a link, such as /tmp on macOS.
  function complete(path) {
    const full = resolve(names[0], path);
    const looksInside = isReal(full) || names.some((name) => isInside(name, full));
    if (path.includes("\0") || (!looksInside && (process.platform === "win32" || !allows(full)))) {
      throw new Refused(`${path} is outside the folders of this server, which are ${names.join(", ")}.`);
    }
    return full;
  }

  return {
    names,

    // If a path that is not from the client is inside.
    allows,

    // The real path of a file that can be read, or undefined if there is none.
    find(path) {
      const real = follow(complete(path));
      if (!real) return undefined;
      const info = statSync(real);
      if (!info.isFile()) throw new Refused(`${path} is not a file.`);
      checkSize(path, info.size);
      return real;
    },

    // A folder that exists and the rest of the path, for a file that may only be in older versions.
    split(path) {
      const full = complete(path);
      const real = follow(full);
      if (real) {
        if (!statSync(real).isFile()) throw new Refused(`${path} is not a file.`);
        return { folder: dirname(real), name: basename(real) };
      }
      let above = dirname(full);
      let folder;
      while (!(folder = follow(above)) || !statSync(folder).isDirectory()) above = dirname(above);
      return { folder, name: relative(above, full).replaceAll(sep, "/") };
    },
  };
}

export function checkSize(path, size) {
  if (size > LIMITS.fileBytes) throw new Refused(`${path} is too large: ${size} bytes, and the limit is ${LIMITS.fileBytes}.`);
}

function isInside(folder, path) {
  const rest = relative(folder, path);
  return !isAbsolute(rest) && rest !== ".." && !rest.startsWith(`..${sep}`);
}
