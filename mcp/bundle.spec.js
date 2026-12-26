import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { makeWord, temporaryFolder } from "../test/helpers.js";

// Starts the server as a client that installs the bundle does. BUNDLE is the folder of an unpacked one, and without it
// this uses the files of the repository.
const ROOT = join(import.meta.dirname, "..");
const bundle = process.env.BUNDLE || ROOT;
const manifest = JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8"));
const word = (text) => makeWord(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);

// Some clients do not start a program, but run the server inside their own.
const INSIDE = ["--import", pathToFileURL(join(ROOT, "test", "inside-client.js")).href];

for (const [where, options] of [
  ["as a program", []],
  ["inside the client", INSIDE],
]) {
  test(`the server starts as the manifest says, ${where}`, { timeout: 60_000 }, async (t) => {
    const client = new Client({ name: "test", version: "1.0.0" });
    // Before the folder is deleted, because Windows does not delete the one of a program that runs.
    t.after(() => client.close());
    const parent = temporaryFolder(t);
    const folders = ["one", "two"].map((name) => join(parent, name));
    for (const folder of folders) mkdirSync(folder);
    writeFileSync(join(folders[0], "a.docx"), word("In 30 days."));
    writeFileSync(join(folders[1], "b.docx"), word("In 14 days."));
    const database = new DatabaseSync(join(folders[0], "c.db"));
    database.exec("CREATE TABLE t(a)");
    database.close();
    writeFileSync(join(parent, "secret.docx"), word("secret"));

    const { command, args } = manifest.server.mcp_config;
    // A list takes the place of its argument.
    const filled = args.flatMap((text) =>
      text === "${user_config.folders}" ? folders : text.replace("${__dirname}", bundle),
    );
    assert.ok(!filled.some((text) => text.includes("${")));
    const transport = new StdioClientTransport({ command, args: [...options, ...filled], cwd: parent });
    await client.connect(transport);
    assert.equal(client.getServerVersion().version, manifest.version);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map(({ name }) => name),
      manifest.tools.map(({ name }) => name),
    );

    const call = async (name, values) => {
      const { content, isError } = await client.callTool({ name, arguments: values });
      return { text: content[0].text, isError };
    };
    assert.match((await call("read_binary_file", { path: "a.docx" })).text, /^In 30 days\.$/m);
    assert.match((await call("read_binary_file", { path: "c.db" })).text, /^CREATE TABLE t\(a\);$/m);
    const paths = { old_path: "a.docx", new_path: join(folders[1], "b.docx") };
    assert.match((await call("compare_binary_files", paths)).text, /^-In 30 days\.\n\+In 14 days\.$/m);
    const outside = await call("read_binary_file", { path: join(parent, "secret.docx") });
    assert.match(outside.text, /outside the folders/);
    assert.equal(outside.isError, true);
  });
}
