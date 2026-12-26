// If a version of Node.js, such as "v22.13.0", has all that unbinary uses.
export function isSupported(version) {
  const [major, minor] = (version ?? "v0.0").slice(1).split(".").map(Number);
  return major > 22 || (major === 22 && minor >= 13);
}
