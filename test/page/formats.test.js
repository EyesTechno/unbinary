import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const folder = join(import.meta.dirname, "../formats");
// SQLite is not on the page, and neither is WOFF2.
const files = readdirSync(folder).filter((name) => name !== "sqlite.test.js");

test("the tests of the formats pass with the pieces of the page in place of the ones of Node.js", () => {
  const NODE_OPTIONS = `--import ${pathToFileURL(join(import.meta.dirname, "browser.js")).href}`;
  const env = { ...process.env, NODE_OPTIONS };
  // The runner of the tests sets it, and then the new one would not run.
  delete env.NODE_TEST_CONTEXT;
  const args = ["--test", "--test-reporter=tap", ...files.map((name) => join(folder, name))];
  const { stdout } = spawnSync(process.execPath, args, { env, encoding: "utf8" });
  const failed = [...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(([, name]) => name).filter((name) => !name.endsWith(".test.js"));
  assert.deepEqual(failed.filter((name) => !/WOFF2/i.test(name)), []);
  assert.ok(Number(/^# pass (\d+)$/m.exec(stdout)?.[1]) > 100, stdout.slice(-500));
});
