import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { bundle } from "../../page/build.js";
import { temporaryFolder } from "../helpers.js";

const folder = join(import.meta.dirname, "../formats");
// SQLite is not on the page, and neither is WOFF2.
const files = readdirSync(folder).filter((name) => name !== "sqlite.test.js");

test("the tests of the formats pass with the code of the page", async (t) => {
  const code = join(temporaryFolder(t), "code.mjs");
  writeFileSync(code, await bundle("test/page/entry.js"));
  const env = { ...process.env, PAGE_CODE: code };
  // The runner of the tests sets it, and then the new one would not run.
  delete env.NODE_TEST_CONTEXT;
  const args = ["--test", "--test-reporter=tap", ...files.map((name) => join(folder, name))];
  const { stdout } = spawnSync(process.execPath, args, { env, encoding: "utf8", maxBuffer: Infinity });
  const failed = stdout
    .split(/^(?=# Subtest: )/m)
    .filter((result) => /^not ok /m.test(result) && !/WOFF2/i.test(result));
  assert.equal(failed.join(""), "");
  assert.ok(Number(/^# pass (\d+)$/m.exec(stdout)?.[1]) > 100, stdout.slice(-500));
});
