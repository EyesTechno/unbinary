// The part of node:path that the formats use.
function normalize(path) {
  const isAbsolute = path.startsWith("/");
  const names = [];
  for (const name of path.split("/")) {
    if (name === "" || name === ".") continue;
    if (name !== "..") names.push(name);
    else if (names.length > 0 && names.at(-1) !== "..") names.pop();
    else if (!isAbsolute) names.push(name);
  }
  const text = `${isAbsolute ? "/" : ""}${names.join("/")}`;
  return path.endsWith("/") && text !== "/" ? `${text || "."}/` : text || ".";
}

export const posix = {
  join(...parts) {
    const path = parts.filter((part) => part !== "").join("/");
    return path === "" ? "." : normalize(path);
  },

  dirname(path) {
    const end = path.replace(/\/+$/, "").lastIndexOf("/");
    if (end === -1) return path.startsWith("/") ? "/" : ".";
    return path.slice(0, end) || "/";
  },

  basename(path) {
    return path.replace(/\/+$/, "").split("/").at(-1);
  },
};
