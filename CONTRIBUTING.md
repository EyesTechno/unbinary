# Contributing

Thanks for helping. You need Node.js 22.13 or later and git. The code has no dependencies, so `npm test` works without installing anything.

## Style

- A function does one thing, and its name says what. No line has several statements, a condition inside another one or an assignment hidden in an expression.
- A comment says why, or shows an example of what the code reads.
- Prettier writes the code in one way, and CI checks it. It is the only thing to install: run `npm ci` once, and `npm run format` before a commit. To skip the commits that only change the format in `git blame`, run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

## Add a format

A format is a few new files, named after its id. There is no list to update, so changes do not collide.

| File | What it holds |
| --- | --- |
| `formats/<id>.js` | The format |
| `test/formats/<id>.test.js` | Its tests |
| `docs/formats/<id>.md` | Its docs, with the same sections as the others |
| `verify/<id>.py` | A comparison with another program, if there is one |

`npm test` fails if one of the first three is missing.

```js
export default {
  id: "example",
  title: "Example",
  extensions: ["example"],
  matches: ({ bytes }) => bytes.toString("latin1", 0, 4) === "EXMP",
  *lines({ bytes }) {
    yield "== Section";
    yield "One line of text";
  },
};
```

- `extensions`: the files that setup sends to unbinary, in lower case.
- `matches(file)`: if the file has this format. It looks at the content, because the name can be wrong. If several match, the first one by id is used.
- `lines(file)`: yields the text to compare, line by line.

A `file` has:

- `bytes`: all its content.
- `zip`: the file as a ZIP, with `names`, `has(name)` and `read(name)`.
- `saveCopy(bytes)`: writes a temporary file and returns its path, for readers that need one.

The words of unbinary itself go in ``say`font ${name}` ``, and the names that the file uses for a format in `word("center")`, both from `src/phrase.js`. The page then says them in other languages and leaves the text of the document as it is. The line is the same for the commands.

There are helpers in `src/xml.js`, and in `src/office.js` for the formats of Microsoft Office. If several formats need another one, add a file called `src/<topic>.js`.

unbinary adds the checksum of the file at the end, escapes control characters and stops at the limits of `src/limits.js`.

## The page

[The page](https://eyestechno.github.io/unbinary/) runs the same formats in a browser. `page/build.js` joins them in one script for the worker, and only changes where the imports from Node.js go: `page/node` has the parts of `node:buffer`, `node:crypto`, `node:path` and `node:zlib` that they use. If a format needs another part, add it there. `npm test` runs the tests of the formats with the code of the page too, so it tells you.

- `node page/e2e/server.js` builds the page and serves it on http://localhost:8125/unbinary/.
- To test it in browsers: `cd page`, `npm ci`, `npx playwright install` and `npm test`.
- Texts are in `page/texts`. A new reason for `Unreadable` needs its Spanish there, and a new phrase in `say` or `word` needs it in `es-phrases.js`. `npm test` says which ones are missing.
- `page/head.js` makes the page of each language and what search engines and link previews read. If the result looks different, make their pictures again: with the server on, `node page/share.js`.
- `?embed&lang=es` is the page inside another one, without its title, its foot and the choice of language. Other pages use it, so keep these names and the id `files`.
- The page can never connect to anything. Keep `connect-src 'none'`.

## The MCP server

`src/mcp.js` answers the messages, whose form is in `src/mcp-protocol.js`. `src/mcp-tools.js` has the tools, `src/mcp-folders.js` the files that they can read and `src/mcp-revisions.js` the ones in the history of git. It has no dependencies, so `npm test` checks its messages without any. To test it with the official client: `cd mcp`, `npm ci` and `npm test`.

Some clients run the server inside their own program, where it cannot start Node.js again. There, `src/convert.js` reads each file in a thread. `test/inside-client.js` makes Node.js look like one of them for the tests.

## What makes a good format

- The same file always gives the same text: nothing that depends on the time, the computer or the order in which the file was saved.
- A small change in the file is a small change in the text. One line for each thing that people would call one: a paragraph, a row, a setting.
- What it cannot show, it says. For a file with parts inside, list each one with its checksum, but the ones that the text already shows, or that change on every save, together in one line.
- Titles of sections start with `== `, because `git diff` repeats the last one after each `@@`.
- If it cannot read a file, it throws `Unreadable` from `src/limits.js`, with the reason.
- Files are not trusted. Think of sizes that are not true, loops and lists that contain themselves.
- It has no new dependencies.

## Check that it is correct

Compare it with a program that other people made, on real files, and write the numbers in the docs, also the bad ones. See [verify](verify/README.md).

The tests make their own files. Do not add files from others unless their license allows it.

## Release a version

1. Put the version in `package.json`, `manifest.json`, `server.json`, also in its address, and the examples of the README. `npm test` fails if one is different.
2. Write what is new in `.github/release-notes/v<version>.md`.
3. When it is merged and the tests pass, start the `Test` workflow by hand, which also runs on macOS.
4. Push the tag `v<version>` on that commit, and do not create the release by hand. The `Release` workflow tries the bundle on each system, creates the release and publishes it to the [MCP Registry](https://registry.modelcontextprotocol.io).

A published version cannot be changed or published again. To fix something, release another one.

## Before you open a pull request

- `npm test` passes.
- One format or change per pull request.
