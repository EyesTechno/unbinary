#!/usr/bin/env node
import { isSupported } from "../src/node.js";

// A program such as "head" stops reading before the end, which is not a problem.
process.stdout.on("error", (error) => {
  if (error.code !== "EPIPE") throw error;
  process.exit();
});

if (isSupported(process.version)) {
  // Only here, because older versions cannot load it.
  const { main } = await import("../src/cli.js");
  process.exitCode = await main(process.argv.slice(2), process.stdout, process.stderr);
} else {
  process.stderr.write(`unbinary needs Node.js 22.13 or later, and this is ${process.version}.\n`);
  process.exitCode = 2;
}
