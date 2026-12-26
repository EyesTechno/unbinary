import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Folders } from "../src/mcp-folders.js";
import { makeTools } from "../src/mcp-tools.js";

// What a release publishes cannot be changed later. mcp/bundle.spec.js starts the server as the manifest says.
const ROOT = join(import.meta.dirname, "..");
const REPOSITORY = "https://github.com/EyesTechno/unbinary";
const read = (name) => readFileSync(join(ROOT, name), "utf8");
const { name, version, license, engines } = JSON.parse(read("package.json"));

test("the files of a release agree", async () => {
  const manifest = JSON.parse(read("manifest.json"));
  const server = JSON.parse(read("server.json"));
  assert.equal(server.packages.length, 1);
  const [bundle] = server.packages;
  assert.deepEqual([manifest.version, server.version, bundle.version], [version, version, version]);
  assert.deepEqual(
    [manifest.name, manifest.license, manifest.compatibility.runtimes.node],
    [name, license, engines.node],
  );
  // The registry tells capital letters apart, and takes 100 characters at most.
  assert.equal(server.name, `io.github.EyesTechno/${name}`);
  assert.equal(server.description, manifest.description);
  assert.ok(server.description.length <= 100);
  assert.equal(server.repository.url, REPOSITORY);
  assert.equal(bundle.identifier, `${REPOSITORY}/releases/download/v${version}/${name}.mcpb`);
  const { list } = await makeTools(new Folders([ROOT]));
  assert.deepEqual(
    manifest.tools.map((tool) => tool.name),
    list.map((tool) => tool.name),
  );
});

test("the examples and the notes are for this version", () => {
  const versions = [...read("README.md").matchAll(/EyesTechno\/unbinary[#@]v([\d.]+\d)/g)].map(([, found]) => found);
  assert.ok(versions.length > 0);
  assert.deepEqual(new Set(versions), new Set([version]));
  assert.ok(existsSync(join(ROOT, `.github/release-notes/v${version}.md`)));
});
