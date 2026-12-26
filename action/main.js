import { appendFileSync } from "node:fs";
import { summarize } from "../src/summary.js";

const { INPUT_BASE, GITHUB_STEP_SUMMARY, GITHUB_OUTPUT } = process.env;

// Only this count goes to the log. Lines of the files there could be commands for the runner.
try {
  const { files, markdown } = await summarize(process.cwd(), INPUT_BASE || "HEAD^1");
  appendFileSync(GITHUB_STEP_SUMMARY, markdown);
  appendFileSync(GITHUB_OUTPUT, `files=${files}\n`);
  console.log(files ? `Files in the summary: ${files}` : "No files for unbinary changed.");
} catch (error) {
  console.log(`::error::${error.message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  process.exitCode = 1;
}
