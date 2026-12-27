"""Compares the text of RTF files with what textutil, which comes with macOS, finds in them. Spaces do not count.

textutil leaves out notes, comments and text boxes, so files where unbinary only has more text are a group apart."""

import re
import subprocess
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import common

MARKS = re.compile(r"\]\([^()\s]*\)|(?<=\S)\(#?\S*\)$|\[(?:footnote|endnote|comment): |\[(?:\w+) \d+ bytes [\da-f]{16}\]|<br>(?:#{1,9} )?|(?<=\| )#{1,9} |\{\+|¶?\+\}|\[-|¶?-\]|\\[nr]|[\[\]|•◦▪·]")

NUMBER = "\ue000"


def letters(text):
    text = re.sub(r"\\u\{([\da-f]+)\}", lambda match: chr(int(match[1], 16)), re.sub(r"(?m)^(?:\s*- |#{1,9} )", "", MARKS.sub("", text)))
    return re.sub("[\\s\u00ad\ufeff\ufffc\u200b-\u200f\u2028-\u202e\0-\x1f]", "", text).replace("\u2011", "-")


def compare(path):
    ours = subprocess.run(["node", common.PROGRAM, "show", path], capture_output=True)
    theirs = subprocess.run(["textutil", "-convert", "txt", "-stdout", path], capture_output=True)
    if ours.returncode or theirs.returncode:
        if ours.returncode and theirs.returncode:
            return "both could not read it", ""
        return f"only {'textutil' if ours.returncode else 'unbinary'} could read it", ""
    body = re.split(r"(?m)^== (?:Header|Footer|Properties|File)$", ours.stdout.decode())[0]
    got, expected = letters(body.replace("[number]", NUMBER)), letters(theirs.stdout.decode())
    # unbinary does not show the numbers of pages.
    if re.fullmatch(re.escape(got).replace(NUMBER, r"(?:\d+|[ivxlcdm]+)"), expected, re.I):
        return "equal", ""
    rest = iter(got)
    kind = "unbinary has more" if all(letter in rest for letter in expected) else "different"
    index = next((i for i, pair in enumerate(zip(got, expected)) if pair[0] != pair[1]), min(len(got), len(expected)))
    return kind, f"letter {index + 1} of {len(got)} and {len(expected)}\n    unbinary: {got[index:index + 60]!r}\n    textutil: {expected[index:index + 60]!r}"


if __name__ == "__main__":
    paths = sys.argv[1:] or sys.stdin.read().splitlines()
    totals = Counter()
    with ProcessPoolExecutor() as pool:
        for path, (kind, detail) in zip(paths, pool.map(compare, paths)):
            totals[kind] += 1
            if kind != "equal":
                print(f"{kind}: {path}\n  {detail}")
    print(f"{len(paths)} files:", ", ".join(f"{count} {kind}" for kind, count in totals.most_common()))
