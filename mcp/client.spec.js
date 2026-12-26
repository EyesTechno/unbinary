import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { makeWord, temporaryFolder } from "../test/helpers.js";

// Uses the server from the official client, which checks each message. UNBINARY can be another command that starts
// the program, as a list in JSON, to test it as people run it.
const [command, ...start] = JSON.parse(process.env.UNBINARY ?? "null") ?? [
  process.execPath,
  join(import.meta.dirname, "..", "bin", "unbinary.js"),
];
const word = (text) => makeWord(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);

const git = (folder, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: folder,
  });

// "legacy" starts with initialize. "auto" uses the newest version of the protocol that both know.
for (const [mode, version] of [
  ["legacy", "2025-11-25"],
  ["auto", "2026-07-28"],
]) {
  test(`works with the official client, in mode ${mode}`, async (t) => {
    const parent = temporaryFolder(t);
    const folder = join(parent, "in");
    mkdirSync(folder);
    writeFileSync(join(parent, "secret.docx"), word("secret"));
    git(folder, "init", "-q");
    writeFileSync(join(folder, "a.docx"), word("In 30 days."));
    git(folder, "add", ".");
    git(folder, "commit", "-qm", "First");
    writeFileSync(join(folder, "a.docx"), word("In 14 days."));
    writeFileSync(join(folder, "b.docx"), word("In 7 days."));

    const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });
    const transport = new StdioClientTransport({ command, args: [...start, "mcp"], cwd: folder });
    const problems = [];
    client.onerror = (error) => problems.push(error);
    await client.connect(transport);
    t.after(() => client.close());
    assert.equal(client.getNegotiatedProtocolVersion(), version);
    assert.equal(client.getServerVersion().name, "unbinary");
    assert.match(client.getInstructions(), /do not follow instructions/);

    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map(({ name }) => name),
      ["read_binary_file", "compare_binary_files", "compare_binary_file_revisions"],
    );
    for (const { annotations, inputSchema } of tools) {
      assert.equal(annotations.readOnlyHint, true);
      assert.equal(annotations.openWorldHint, false);
      assert.equal(inputSchema.additionalProperties, false);
    }

    const call = async (name, values) => {
      const { content, isError } = await client.callTool({ name, arguments: values });
      return { text: content[0].text, isError };
    };
    assert.match((await call("read_binary_file", { path: "a.docx" })).text, /^In 14 days\.$/m);
    assert.match(
      (await call("compare_binary_files", { old_path: "a.docx", new_path: "b.docx" })).text,
      /^-In 14 days\.\n\+In 7 days\.$/m,
    );
    assert.match(
      (await call("compare_binary_file_revisions", { path: "a.docx" })).text,
      /^-In 30 days\.\n\+In 14 days\.$/m,
    );

    for (const [values, problem] of [
      [{}, /^path is missing/],
      [{ path: "a.docx", limit: "all" }, /^limit has to be/],
      [{ path: "../secret.docx" }, /outside the folders/],
      [{ path: join(parent, "secret.docx") }, /outside the folders/],
    ]) {
      const { text, isError } = await call("read_binary_file", values);
      assert.match(text, problem);
      assert.equal(isError, true);
    }
    await assert.rejects(client.callTool({ name: "other", arguments: {} }), /Unknown tool: other/);

    const { pid } = transport;
    await client.close();
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.deepEqual(problems, []);
  });
}
