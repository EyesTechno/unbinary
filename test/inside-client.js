import { PassThrough, Readable } from "node:stream";

// With --import, makes Node.js look like a client that runs MCP servers inside its own program, made with Electron:
// process.execPath is not Node.js, and process.stdin is an object with the methods of another one.
Object.defineProperty(process, "versions", { value: { ...process.versions, electron: "1.0.0" } });
process.execPath = "not-node";

const input = process.stdin.pipe(new PassThrough());
const stdin = new Readable({ read() {} });
for (const name of [
  "read",
  "push",
  "unshift",
  "pause",
  "resume",
  "pipe",
  "unpipe",
  "on",
  "once",
  "removeListener",
  "removeAllListeners",
  "setEncoding",
  "destroy",
  "isPaused",
]) {
  stdin[name] = input[name].bind(input);
}
Object.defineProperty(process, "stdin", { value: stdin });
