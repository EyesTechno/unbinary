import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { makeWord, temporaryFolder } from "./helpers.js";

// The messages as they are. mcp/client.spec.js does the same with the official client.
const PROGRAM = join(import.meta.dirname, "..", "bin", "unbinary.js");
const MODERN = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};
const word = (...texts) => makeWord(texts.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join(""));

const git = (folder, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: folder,
    encoding: "utf8",
  });

function commit(folder, files) {
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
  git(folder, "add", "--all");
  git(folder, "commit", "-qm", "Change");
}

// Starts the server in a folder. `lines` has all that it wrote.
function start(t, folder, args = []) {
  const temporary = temporaryFolder(t);
  const env = { ...process.env, TMPDIR: temporary, TEMP: temporary, TMP: temporary };
  const child = spawn(process.execPath, [PROGRAM, "mcp", ...args], {
    cwd: folder,
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  const lines = [];
  const waiting = new Map();
  const reader = createInterface({ input: child.stdout });
  reader.on("line", (line) => {
    const message = JSON.parse(line);
    assert.equal(message.jsonrpc, "2.0");
    lines.push(message);
    waiting.get(message.id)?.(message);
  });
  let next = 0;
  const write = (text) => child.stdin.write(`${text}\n`);
  const send = (message) => write(JSON.stringify({ jsonrpc: "2.0", ...message }));
  const ask = (method, params = {}, id = ++next) => {
    const answer = new Promise((resolve) => waiting.set(id, resolve));
    send({ id, method, params: { _meta: MODERN, ...params } });
    return answer;
  };
  const call = async (name, values) => {
    const { result } = await ask("tools/call", { name, arguments: values });
    return { text: result.content[0].text, isError: result.isError };
  };
  const close = async () => {
    const closed = once(child, "close");
    child.stdin.end();
    const [status] = await closed;
    assert.deepEqual(readdirSync(temporary), []);
    return status;
  };
  return { ask, call, child, close, lines, send, temporary, write };
}

test("answers clients that start with initialize", async (t) => {
  const { ask, close } = start(t, temporaryFolder(t));
  const plain = { _meta: undefined };
  assert.equal((await ask("tools/list", plain)).error.code, -32602);
  const { result } = await ask("initialize", {
    ...plain,
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "t", version: "1" },
  });
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.equal(
    (await ask("initialize", { ...plain, protocolVersion: "1999-01-01" })).result.protocolVersion,
    "2025-11-25",
  );
  assert.deepEqual((await ask("ping", plain)).result, {});
  const { tools } = (await ask("tools/list", plain)).result;
  assert.deepEqual(
    tools.map(({ name }) => name),
    ["read_binary_file", "compare_binary_files", "compare_binary_file_revisions"],
  );
  assert.equal((await ask("resources/list", plain)).error.code, -32601);
  assert.equal(await close(), 0);
});

test("answers clients that say the version in each request", async (t) => {
  const { ask, lines, close } = start(t, temporaryFolder(t));
  const { result } = await ask("server/discover");
  assert.deepEqual(result.supportedVersions, ["2026-07-28"]);
  for (const answer of [result, (await ask("tools/list")).result]) {
    assert.equal(answer.resultType, "complete");
    assert.equal(answer.cacheScope, "private");
    assert.equal(answer._meta["io.modelcontextprotocol/serverInfo"].name, "unbinary");
  }
  const wrong = await ask("tools/list", {
    _meta: { ...MODERN, "io.modelcontextprotocol/protocolVersion": "1900-01-01" },
  });
  assert.deepEqual(wrong.error.data, { supported: ["2026-07-28"], requested: "1900-01-01" });
  assert.equal(wrong.error.code, -32022);
  const { "io.modelcontextprotocol/clientCapabilities": _, ...partial } = MODERN;
  assert.equal((await ask("tools/list", { _meta: partial })).error.code, -32602);
  assert.equal((await ask("tools/call", { name: "other" })).error.code, -32602);
  ask("subscriptions/listen", { notifications: { toolsListChanged: true } }, "listen");
  await ask("server/discover");
  const { method, params } = lines.at(-2);
  assert.equal(method, "notifications/subscriptions/acknowledged");
  assert.deepEqual(params, { _meta: { "io.modelcontextprotocol/subscriptionId": "listen" }, notifications: {} });
  assert.equal(await close(), 0);
});

test("goes on after messages that are wrong", async (t) => {
  const { ask, lines, send, write, close } = start(t, temporaryFolder(t));
  write("{");
  write("");
  write("[]");
  write('{"jsonrpc":"2.0","id":null,"method":"ping"}');
  write('{"jsonrpc":"2.0","id":"a","method":"ping","params":[]}');
  send({ method: "notifications/cancelled", params: { requestId: "none" } });
  send({ method: "notifications/cancelled", params: null });
  send({ method: "notifications/other" });
  send({ id: 5, result: {} });
  await ask("server/discover", {}, "last \u2028");
  assert.deepEqual(
    lines.map(({ id, error }) => [id, error?.code]),
    [
      [undefined, -32700],
      [undefined, -32600],
      [undefined, -32600],
      ["a", -32602],
      ["last \u2028", undefined],
    ],
  );
  assert.equal(await close(), 0);
});

test("reads a file in pages", async (t) => {
  const folder = temporaryFolder(t);
  const texts = Array.from({ length: 300 }, (_, index) => `Line ${index} of the text 😀`);
  writeFileSync(join(folder, "a.docx"), word(...texts, "😀".repeat(1500)));
  writeFileSync(join(folder, "empty.txt"), "");
  const { call, close } = start(t, folder);
  let all = "";
  for (let offset = 0; offset !== undefined;) {
    const { text, isError } = await call("read_binary_file", { path: "a.docx", offset, limit: 1001 });
    assert.equal(isError, false);
    const [, mark, content] = /^<(file-content-[\da-f-]{36})>\n([^]*)\n<\/\1>$/m.exec(text);
    assert.ok(mark);
    assert.ok(content.isWellFormed());
    const [, from, to, total, next] =
      /^Characters (\d+) to (\d+) of (\d+)\. (?:There is more: use offset (\d+)|This is the end)/.exec(text);
    assert.equal(Number(from), offset);
    assert.ok(to - from <= 1001);
    all += content + (content.length < to - from ? "\n" : "");
    offset = next && Number(next);
    if (!next) assert.equal(all.length, Number(total));
  }
  assert.ok(all.startsWith(`${texts.join("\n")}\n${"😀".repeat(1500)}\n`));
  assert.match(all, /\d+ bytes, sha256 [\da-f]{64}\n$/);

  const past = await call("read_binary_file", { path: "a.docx", offset: 1e9 });
  assert.match(past.text, /^offset is past the end: there are \d+ characters\.$/);
  assert.deepEqual(await call("read_binary_file", { path: "empty.txt" }), {
    text: "The file is empty.",
    isError: false,
  });
  await close();
});

test("says what is wrong with the arguments", async (t) => {
  const { call, close } = start(t, temporaryFolder(t));
  for (const [values, problem] of [
    [{}, /^path is missing/],
    [[], /not an object/],
    [{ path: 1 }, /^path has to be of type string/],
    [{ path: "" }, /^path is empty/],
    [{ path: "a", limit: 1 }, /^limit has to be from 1000 to 100000/],
    [{ path: "a", offset: -1 }, /^offset has to be 0 or more/],
    [{ path: "a", offset: 1.5 }, /^offset has to be of type integer/],
    [{ path: "a", other: 1 }, /^There is no argument other/],
    [{ path: "a" }, /^There is no file a\./],
    [{ path: "." }, /is not a file/],
  ]) {
    const { text, isError } = await call("read_binary_file", values);
    assert.match(text, problem);
    assert.equal(isError, true);
  }
  await close();
});

test("only reads inside its folders", async (t) => {
  const outside = temporaryFolder(t);
  const parent = temporaryFolder(t);
  const [folder, other] = [join(parent, "in"), join(parent, "in too")];
  for (const path of [folder, other]) mkdirSync(path);
  writeFileSync(join(outside, "secret.docx"), word("secret"));
  writeFileSync(join(parent, "secret.docx"), word("secret"));
  writeFileSync(join(other, "b.docx"), word("In the other."));
  writeFileSync(join(folder, "..a.docx"), word("Two dots."));
  // Windows only lets some users make links to files, but anyone can make a junction.
  symlinkSync(outside, join(folder, "link"), "junction");
  symlinkSync(other, join(folder, "good"), "junction");
  if (process.platform !== "win32") symlinkSync(join(outside, "secret.docx"), join(folder, "file.docx"));

  const one = start(t, folder);
  const refused = [
    "../secret.docx",
    "..",
    join(parent, "secret.docx"),
    join(outside, "secret.docx"),
    join("link", "secret.docx"),
    "../in too/b.docx",
    "good/b.docx",
    "a\0",
  ];
  if (process.platform !== "win32") refused.push("file.docx");
  else refused.push("\\\\localhost\\c$\\secret.docx");
  for (const path of refused) {
    for (const [name, values] of [
      ["read_binary_file", { path }],
      ["compare_binary_files", { old_path: "..a.docx", new_path: path }],
      ["compare_binary_file_revisions", { path }],
    ]) {
      const { text, isError } = await one.call(name, values);
      assert.match(text, /outside the folders of this server/, path);
      assert.equal(isError, true);
    }
  }
  assert.match((await one.call("read_binary_file", { path: "..a.docx" })).text, /^Two dots\.$/m);
  await one.close();

  const two = start(t, parent, ["in", "in too"]);
  for (const path of ["good/b.docx", join(other, "b.docx")])
    assert.match((await two.call("read_binary_file", { path })).text, /^In the other\.$/m);
  assert.match((await two.call("read_binary_file", { path: "../secret.docx" })).text, /outside/);
  await two.close();
});

test("compares two files", async (t) => {
  const folder = temporaryFolder(t);
  writeFileSync(join(folder, "a.docx"), word("In 30 days."));
  writeFileSync(join(folder, "b.docx"), word("In 14 days."));
  const { call, close } = start(t, folder);
  const { text, isError } = await call("compare_binary_files", { old_path: "a.docx", new_path: "b.docx" });
  assert.equal(isError, false);
  assert.match(text, /^-In 30 days\.\n\+In 14 days\.$/m);
  const words = await call("compare_binary_files", { old_path: "a.docx", new_path: "b.docx", word_diff: true });
  assert.match(words.text, /^In \[-30-\]\{\+14\+\} days\.$/m);
  const same = await call("compare_binary_files", { old_path: "a.docx", new_path: "a.docx" });
  assert.deepEqual(same, { text: "There are no differences.", isError: false });
  await close();
});

test("compares a file between revisions", async (t) => {
  const folder = temporaryFolder(t);
  git(folder, "init", "-q");
  mkdirSync(join(folder, "sub"));
  commit(folder, { "sub/a.docx": word("In 30 days."), "gone.docx": word("Gone.") });
  git(folder, "tag", "first");
  rmSync(join(folder, "gone.docx"));
  commit(folder, { "sub/a.docx": word("In 14 days.") });
  renameSync(join(folder, "sub/a.docx"), join(folder, "sub/b.docx"));
  commit(folder, {});
  writeFileSync(join(folder, "sub/b.docx"), word("In 7 days."));
  const { call, close } = start(t, folder);
  const compare = async (values) => (await call("compare_binary_file_revisions", values)).text;
  assert.match(await compare({ path: "sub/b.docx" }), /^-In 14 days\.\n\+In 7 days\.$/m);
  assert.match(await compare({ path: "sub/a.docx", from: "first", to: "HEAD~1" }), /^-In 30 days\.\n\+In 14 days\.$/m);
  assert.match(
    await compare({ path: "sub/b.docx", from: "first", old_path: "sub/a.docx" }),
    /^-In 30 days\.\n\+In 7 days\.$/m,
  );
  assert.match(await compare({ path: "sub/b.docx", from: "first", to: "HEAD" }), /^new file mode[^]*^\+In 14 days\.$/m);
  assert.match(await compare({ path: "gone.docx", from: "first" }), /^deleted file mode[^]*^-Gone\.$/m);
  assert.equal(await compare({ path: "sub/b.docx", from: "HEAD", to: "HEAD" }), "There are no differences.");
  assert.match(await compare({ path: "none.docx" }), /^none\.docx is not in HEAD or on disk/);
  for (const from of ["none", "--all", "HEAD:sub/b.docx"])
    assert.match(await compare({ path: "sub/b.docx", from }), /^There is no commit/);
  await close();

  const below = start(t, join(folder, "sub"));
  assert.match(
    (await below.call("compare_binary_file_revisions", { path: "b.docx" })).text,
    /The git repository of b\.docx is in .* outside the folders/,
  );
  await below.close();
});

test("does not follow a .git file to another repository", async (t) => {
  const [hidden, folder] = [temporaryFolder(t), temporaryFolder(t)];
  git(hidden, "init", "-q");
  commit(hidden, { "a.docx": word("secret") });
  writeFileSync(join(folder, ".git"), `gitdir: ${join(hidden, ".git")}\n`);
  const { call, close } = start(t, folder);
  const { text, isError } = await call("compare_binary_file_revisions", { path: "a.docx" });
  assert.match(text, /outside the folders of this server/);
  assert.equal(isError, true);
  await close();
});

test("reads files of Git LFS only inside its folders", async (t) => {
  const [folder, outside] = [temporaryFolder(t), temporaryFolder(t)];
  git(folder, "init", "-q");
  const content = word("From Git LFS.");
  const id = createHash("sha256").update(content).digest("hex");
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${id}\nsize ${content.length}\n`;
  for (const storage of [join(folder, ".git", "lfs"), outside]) {
    const object = join(storage, "objects", id.slice(0, 2), id.slice(2, 4), id);
    mkdirSync(dirname(object), { recursive: true });
    writeFileSync(object, content);
  }
  commit(folder, { "a.docx": pointer });
  // The server does not have to start in the repository.
  const { call, close } = start(t, outside, [folder]);
  assert.match((await call("read_binary_file", { path: "a.docx" })).text, /^From Git LFS\.$/m);
  rmSync(join(folder, "a.docx"));
  assert.match((await call("compare_binary_file_revisions", { path: "a.docx" })).text, /^-From Git LFS\.$/m);
  git(folder, "config", "lfs.storage", outside);
  writeFileSync(join(folder, "a.docx"), pointer);
  assert.match((await call("read_binary_file", { path: "a.docx" })).text, /^oid sha256:/m);
  await close();
});

test("keeps the limits, and says when it cannot read a file", async (t) => {
  const folder = temporaryFolder(t);
  writeFileSync(join(folder, "large.docx"), "");
  truncateSync(join(folder, "large.docx"), 100 * 1024 * 1024 + 1);
  writeFileSync(join(folder, "bad.docx"), Buffer.from([0, 1]));
  const { call, close } = start(t, folder);
  const large = await call("read_binary_file", { path: "large.docx" });
  assert.match(large.text, /^large\.docx is too large: 104857601 bytes/);
  assert.equal(large.isError, true);
  const bad = await call("read_binary_file", { path: "bad.docx" });
  assert.match(bad.text, /^unbinary could not read this file: .* 2 bytes, sha256/m);
  assert.equal(bad.isError, true);
  await close();
});

test("stops when the client cancels or leaves", async (t) => {
  const folder = temporaryFolder(t);
  // Takes a few seconds.
  writeFileSync(join(folder, "slow.docx"), makeWord("<w:p><w:r><w:t>Slow</w:t></w:r></w:p>".repeat(500_000)));
  writeFileSync(join(folder, "a.docx"), word("Fast."));
  const { ask, call, close, lines, send } = start(t, folder);
  const slow = { name: "read_binary_file", arguments: { path: "slow.docx" } };
  ask("tools/call", slow, "running");
  ask("tools/call", slow, "waiting");
  send({ method: "notifications/cancelled", params: { requestId: "waiting" } });
  await ask("server/discover");
  send({ method: "notifications/cancelled", params: { requestId: "running" } });
  assert.match((await call("read_binary_file", { path: "a.docx" })).text, /^Fast\.$/m);
  ask("tools/call", slow, "left");
  await ask("server/discover");
  assert.equal(await close(), 0);
  assert.deepEqual(
    lines.filter(({ id }) => typeof id === "string"),
    [],
  );
});

test("does not start in a folder that is not there", (t) => {
  const folder = temporaryFolder(t);
  assert.throws(
    () => execFileSync(process.execPath, [PROGRAM, "mcp", "none"], { cwd: folder, stdio: "pipe" }),
    ({ status, stdout, stderr }) => status === 2 && stdout.length === 0 && /ENOENT.*none/.test(stderr),
  );
});
