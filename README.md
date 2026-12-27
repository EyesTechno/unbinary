# unbinary

Readable `git diff` for Office files, PDFs, databases and other files that git calls binary. [All the formats](docs/formats).

```bash
npx github:EyesTechno/unbinary#v0.7.0 setup
```

Before:

```
$ git diff
Binary files a/contract.docx and b/contract.docx differ
```

After:

```diff
$ git diff
 # Terms
 This agreement is between both parties.
-Payment is due in 30 days.
+Payment is due in 14 days.

 == Parts
-(text and formats) 342 bytes e2298005894088a1
+(text and formats) 342 bytes 3bcef06d87f03cae
```

No git? [Compare two files on a page](https://eyestechno.github.io/unbinary/). It reads them in your browser and does not upload them.

It works with `git diff`, `git show`, `git log -p` and `git blame`, on Linux, macOS and Windows. With Git LFS, it reads the versions that are already on your computer and never downloads others: see [below](#git-lfs). It needs Node.js 22.13 or later and git.

[docs/formats](docs/formats) has a page for each format, with what it shows, what it does not, and how many real files gave the same result as another program. If something is not in version 0.1.0, it says from which one.

On 77 real changes of Office files and PDFs from public repositories, not used to improve it, the diff showed the change and little else in 70. This was measured with the code after version 0.7.0, and that version had 67. The problem of the other 7 was extra lines, such as the formats of a sheet that move with a new row.

Word, PowerPoint and OpenDocument text and slides also have the formats, such as a word made bold or another margin, in their own section after the text.

Every file ends with its size and checksum, and Office files also list the parts that the text does not show, such as images. A change there is still visible. There is never an empty diff for a file that changed.

## Commands

All of them go after `npx github:EyesTechno/unbinary#v0.7.0`.

| Command | What it does |
| --- | --- |
| `setup` | Turns it on for the repository in this folder, and shows what it writes |
| `setup --only docx,xlsx` | The same, but only for files with these extensions |
| `setup --global` | Turns it on for all your repositories |
| `setup --dry-run` | Only shows what it would write |
| `remove` | Turns it off and deletes all that setup wrote |
| `status` | Says if it is on, for which files, with which Node.js, and if it needs an update |
| `show <file>` | Prints a file the way `git diff` sees it |
| `compare <old> <new>` | Shows the diff of two files, which do not have to be in a repository. `--word-diff` marks just the words |

Setup only writes inside `.git`: a copy of the program, two settings in `config` and the list of files in `info/attributes`. It is not part of the commits, so each person sets up their own copy. To update, run it again with the number of the [newest version](https://github.com/EyesTechno/unbinary/releases), and with the same `--only` if you used it.

`setup --global` writes to your own git configuration and attributes file, and copies the program to `~/.local/share/unbinary`. If a repository has rules for these files in its `.gitattributes`, such as `*.docx binary`, git follows those. There, use `setup` without `--global`. The exception is `diff=astextplain`, which many repositories have and only works on Windows: `--global` makes it use unbinary on other systems. `remove --global` undoes it, and `status --global` shows it.

For long paragraphs, `git diff --word-diff` marks just the words that changed. `git diff --no-textconv` skips unbinary once.

### Git LFS

Git LFS only downloads the version of a file that you have checked out. If the other side of a diff is not on your computer, it shows the three lines that git stores in its place, and all the text on this side looks new:

```diff
-version https://git-lfs.github.com/spec/v1
-oid sha256:c446bfc9dc71805969166dc331403a7e40a95a4991b84e82fee1c63af5deb55d
-size 753
+Payment is due in 14 days.
```

To compare them, get the missing one with `git lfs fetch origin <commit>`, or all of them with `git lfs fetch --all`.

## In pull requests

This workflow writes the diff of these files in the summary of the job. It only needs permission to read, so it also works for pull requests from forks.

```yaml
name: Diff of binary files
on: pull_request
permissions:
  contents: read
jobs:
  diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 2
      - uses: EyesTechno/unbinary@v0.7.0
```

The summary has up to 100 kB for each file and 900 kB in total. To compare with another commit, set `base`, and `fetch-depth: 0` in the checkout.

## MCP server

Any MCP client can read and compare these files with it. It has three tools, which only read:

| Tool | What it does |
| --- | --- |
| `read_binary_file` | Returns a file as text |
| `compare_binary_files` | Returns the diff of two files |
| `compare_binary_file_revisions` | Returns the diff of a file between two git commits, or a commit and the file on disk |

```json
{
  "mcpServers": {
    "unbinary": {
      "command": "npx",
      "args": ["-y", "github:EyesTechno/unbinary#v0.7.0", "mcp", "/path/to/folder"]
    }
  }
}
```

For clients that install bundles, there is `unbinary.mcpb` in the [newest version](https://github.com/EyesTechno/unbinary/releases/latest). It asks for the folders.

It only reads inside the folders at the end of `args`, or the current one if there are none, and does not follow links out of them. To compare commits, the `.git` of the repository has to be inside too. It never uses the network. Long results come in pages of 20,000 characters.

The text of a file can try to give orders to the client. The server marks where that text starts and ends and says that it is data, but it cannot stop a client from following it. Be careful with files you do not trust.

## What it does not do

- **It does not change GitHub.** The page with the changes, and the ones of other services, still say that the file is binary.
- It does not merge these files. In a conflict you still have to choose one.
- The diff is to be read, not applied. To make a patch, use `git diff --no-textconv --binary` or `git format-patch`.
- It does not read files over 100 MB, or with more than 300 MB once unpacked. These, and the ones that are damaged or need a password, show one line with the reason, the size and the checksum.

## Files you do not trust

It does not run macros, formulas or SQL from the files, expand XML entities, load extensions or use the network. It never writes the parts of a ZIP to disk. Each file has a limit of size, memory and time, and control characters are shown as text, such as `\u{1b}`, so they cannot change your terminal.

## Other tools

- [pandiff](https://github.com/davidar/pandiff) for prose: it uses Pandoc and knows many document formats.
- [git-xl](https://github.com/xltrail/git-xl) for the VBA code in Excel files.
- [git-unveil](https://github.com/wisher567/git-unveil) for Parquet and `.xlsb`. It also reads `.xlsx`, `.xls` and SQLite, and can comment on pull requests. It is a single program without Node.js.
- [diff-pdf](https://github.com/vslavik/diff-pdf) for how the pages of a PDF look.
- [nbdime](https://github.com/jupyter/nbdime) for Jupyter notebooks. It can also merge them.
- [sqldiff](https://www.sqlite.org/sqldiff.html) for the SQL that turns one SQLite database into another.
- [diffoscope](https://diffoscope.org) for almost any file, in much more depth. It is slower and uses many other programs.

## Contributing

Each format is one file. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to add one.

Released under the MIT License.
