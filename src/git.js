import { execFileSync } from "node:child_process";

// Returns a function that runs git in a folder and gives what it says, without the end of the last line.
export function gitIn(folder, options) {
  const all = { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options };
  return (...args) => execFileSync("git", args, all).replace(/\r?\n$/, "");
}
