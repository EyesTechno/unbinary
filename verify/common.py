"""Compares what unbinary prints with what another program reads from the same files."""

import hashlib
import math
import re
import signal
import subprocess
import sys
import zipfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from decimal import Decimal
from functools import partial
from pathlib import Path

PROGRAM = Path(__file__).parent.parent / "bin" / "unbinary.js"
# For the formats where the text of unbinary is not in the lines of the file.
IN_PLACE = Path(__file__).with_name("in-place.js")
SECONDS = 60
UNSAFE = re.compile("[\0-\x08\n-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ufeff]")


def escape(text):
    """Control characters, the way unbinary shows them."""
    short = {"\n": "\\n", "\r": "\\r"}
    return UNSAFE.sub(lambda m: short.get(m[0], f"\\u{{{ord(m[0]):x}}}"), text)


def number(value):
    """The shortest number that is the same, as JavaScript writes it, or all the digits of a whole one."""
    if isinstance(value, int):
        return str(value)
    digits = Decimal(repr(value)).normalize()
    if value == 0 or -7 < digits.adjusted() < 21:
        return f"{digits:f}"
    return re.sub(r"E([+-])", r"e\1", f"{digits:E}")


def number_from(text):
    return int(text) if re.fullmatch(r"-?\d+", text) else float(text)


def sheet_number(value):
    """The number of a cell. Excel and LibreOffice show 15 digits of a decimal."""
    is_decimal = isinstance(value, float) and math.isfinite(value) and not value.is_integer()
    return number(float(f"{value:.15g}") if is_decimal else value)


def without_author(text, author):
    """The text of a note, without the line with its author that Excel puts first."""
    return text.removeprefix(f"{author}:\n") if author else text


def read_parts(path):
    with zipfile.ZipFile(path) as file:
        names = sorted({name for name in file.namelist() if not name.endswith("/")}, key=lambda n: n.encode("utf-16-be"))
        for name in names:
            yield name, file.read(name)


def part_line(name, content):
    return f"{name} {len(content)} bytes {hashlib.sha256(content).hexdigest()[:16]}"


def zip_parts(path):
    yield from ["", "== Parts"]
    for name, content in read_parts(path):
        yield part_line(name, content)


# The same groups as src/parts.js.
SHOWN = re.compile(
    r"word/(document|header|footer|footnotes|endnotes|numbering|styles|people|comments\w*?)\d*\.xml"
    r"|xl/(workbook|sharedStrings|styles|comments\d*)\.xml"
    r"|xl/(worksheets|chartsheets|tables|comments|threadedComments|persons)/[^/]+\.xml|xl/drawings/[^/]+\.(xml|vml)"
    r"|ppt/(presentation|commentAuthors|authors)\.xml"
    r"|ppt/(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters|comments)/[^/]+\.xml"
    r"|(.*/)?(content|styles)\.xml"
)
SAVED = re.compile(
    r"mimetype|manifest\.rdf|layout-cache|\[Content_Types\]\.xml|.*\.rels|META-INF/manifest\.xml|(docProps|Thumbnails|Configurations2)/.*"
    r"|(.*/)?(meta|settings)\.xml|word/(webSettings|fontTable|stylesWithEffects)\.xml|customXml/itemProps\d+\.xml"
    r"|xl/calcChain\.xml|.*/printerSettings/[^/]+"
    r"|ppt/(viewProps|presProps|tableStyles|revisionInfo)\.xml|ppt/changesInfos/.*"
)


def page_number(code, text):
    """If a field gives a number of page, which unbinary does not show because it changes on its own."""
    is_page = re.match(r"\s*(page|numpages|sectionpages|pageref)\b", code, re.I)
    return bool(is_page and re.fullmatch(r"\s*(\d+|[ivxlcdm]+)\s*", text, re.I))


def link(code):
    """Where the link of a field goes, or None if it is a place in the same document."""
    found = re.match(r'\s*HYPERLINK\s+(?:\\[hn]\s+)*"([^"]+)"', code, re.I)
    if not found:
        return None
    place = re.search(r'\\l\s+"([^"]+)"', code[found.end() :], re.I)
    return found[1].replace("\\\\", "\\") + (f"#{place[1]}" if place else "")


# The parts whose checksum is in the text of the file that is being read.
NAMED = set()


def short_name(part):
    """The name of a part without the number that Office gives it, and with the start of its checksum."""
    return with_checksum(str(part.partname)[1:], part.blob)


def with_checksum(name, content):
    short = without_number(name)
    if short == name:
        return name
    base = short.split("/")[-1]
    if base.endswith(".xml"):
        return base
    NAMED.add(name)
    return f"{base} {hashlib.sha256(content).hexdigest()[:8]}"


def without_number(name):
    """The name without what the program puts in it. In OpenDocument that is all of it."""
    name = re.sub(r"^((?:word|ppt|xl|customXml)/.*[a-z_])\d+(\.\w+)$", r"\1\2", name, flags=re.I)
    return re.sub(r"^(Pictures|media)/[^/]+?(\.\w+)$", r"\1/image\2", name)


def office_parts(path):
    """The parts that the text does not show, and then the others in one line for each group."""
    groups = {"charts": [], "text and formats": [], "settings and properties": []}
    others = []
    yield from ["", "== Parts"]
    for name, content in read_parts(path):
        if SHOWN.fullmatch(name):
            groups["text and formats"].append((name, content))
        elif SAVED.fullmatch(name):
            groups["settings and properties"].append((name, content))
        elif re.fullmatch(r"(word|ppt|xl)/charts/[^/]+\.xml", name):
            groups["charts"].append((name, content))
        elif name not in NAMED:
            others.append(part_line(without_number(name), content))
    yield from sorted(others, key=lambda line: line.encode("utf-16-be"))
    yield from group_lines(groups)


def group_lines(groups):
    """One line for all the parts of each group that is not empty."""
    for title, parts in groups.items():
        if parts:
            together = b"".join(f"{name} {len(content)}\n".encode() + content for name, content in parts)
            size = sum(len(content) for _, content in parts)
            yield f"({title}) {size} bytes {hashlib.sha256(together).hexdigest()[:16]}"


def file_lines(path):
    content = Path(path).read_bytes()
    return ["", "== File", f"{len(content)} bytes, sha256 {hashlib.sha256(content).hexdigest()}", ""]


def too_slow(*_):
    raise TimeoutError(f"the reference took more than {SECONDS} seconds")


def compare(reference, tidy, program, path):
    run = subprocess.run(["node", program, "show", path], capture_output=True)
    ours = run.stdout.decode()
    NAMED.clear()
    # Some files are made to take forever.
    signal.signal(signal.SIGALRM, too_slow)
    signal.alarm(SECONDS)
    try:
        expected = [escape(line) for line in reference(path)] + file_lines(path)
        # Python keeps halves of characters that no UTF-8 text can have.
        expected = "\n".join(expected).encode("utf-8", "surrogatepass").decode("utf-8", "replace").split("\n")
    except Exception as error:
        kind = "both could not read it" if run.returncode else "only unbinary could read it"
        return kind, f"{type(error).__name__}: {error}"[:150]
    finally:
        signal.alarm(0)
    if run.returncode:
        return "only the reference could read it", ours.strip()[:150]
    got = ours.split("\n")
    if tidy:
        got, expected = tidy(got), tidy(expected)
    if got == expected:
        return "equal", ""
    pairs = zip(got + [None] * len(expected), expected + [None] * len(got))
    index, (mine, theirs) = next((i, pair) for i, pair in enumerate(pairs) if pair[0] != pair[1])
    return "different", f"line {index + 1}\n    unbinary:  {mine!r:.300}\n    reference: {theirs!r:.300}"


def main(reference, tidy=None, program=PROGRAM):
    """Takes the paths from the arguments, or one per line from the standard input.

    With tidy, the lines of both go through it before they are compared. The program is what prints the ones of unbinary.
    """
    paths = sys.argv[1:] or sys.stdin.read().splitlines()
    totals = Counter()
    with ProcessPoolExecutor() as pool:
        for path, (kind, detail) in zip(paths, pool.map(partial(compare, reference, tidy, program), paths)):
            totals[kind] += 1
            if kind != "equal":
                print(f"{kind}: {path}\n  {detail}")
    print(f"{len(paths)} files:", ", ".join(f"{count} {kind}" for kind, count in totals.most_common()))
