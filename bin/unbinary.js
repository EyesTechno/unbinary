#!/usr/bin/env node
import { main } from "../src/cli.js";

// A program such as "head" stops reading before the end, which is not a problem.
process.stdout.on("error", (error) => {
  if (error.code !== "EPIPE") throw error;
  process.exit();
});

process.exitCode = await main(process.argv.slice(2), process.stdout, process.stderr);
