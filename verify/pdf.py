"""Compares PDF files with pdftotext from Poppler, and with pikepdf for all that is not text."""

import hashlib
import re
import subprocess
import tempfile
import unicodedata
from decimal import Decimal
from pathlib import Path

import pikepdf
from common import IN_PLACE, main

RIGHT_TO_LEFT = re.compile("[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]")
INVISIBLE = re.compile("[\0-\x1f\x7f-\x9f\xad\u200e\u200f\u202a-\u202e\u2066-\u2069]|\\s|\\\\u\\{[0-9a-f]+\\}")
EXTRA = re.compile(r"\[(link|comment|field [^\n]*?)\] ?")
COMMENTS = "Text FreeText Highlight Underline Squiggly StrikeOut Stamp Caret Ink Line Square Circle Polygon PolyLine FileAttachment"


def tidy(lines):
    """Poppler decides on its own where there is a space, so only the letters of a page are compared."""
    result, letters = [], None
    for line in [*lines, "== End"]:
        if letters is not None and (line == "" or line.startswith("== ") or EXTRA.match(line)):
            text = INVISIBLE.sub("", unicodedata.normalize("NFKC", letters))
            # Poppler turns around the text that goes from right to left.
            result.append("".join(sorted(text)) if RIGHT_TO_LEFT.search(text) else text)
            letters = None
        if line == "== Page":
            result.append(line)
            letters = ""
        elif letters is None:
            result.append(line)
        elif not re.match(r"\[image \S+ x \S+\] \d+ bytes|\(the file does not say what \d+ of|\(a part of this page is damaged", line):
            letters += line
    return result


def sha(content):
    return f"{len(content)} bytes {hashlib.sha256(content).hexdigest()[:16]}"


def one_line(value):
    return re.sub(r"\s*[\r\n]\s*", "<br>", str(value).strip()) if isinstance(value, (str, pikepdf.String)) else ""


def texts_of(pdf, name):
    """The text of each page, without what goes over it, hidden layers, and the limits of the page."""
    for page in pdf.pages:
        for key in ("/Annots", "/CropBox"):
            if key in page:
                del page[key]
        try:
            left, bottom, right, top = (float(side) for side in page.mediabox)
            wide, high = 3 * abs(right - left), 3 * abs(top - bottom)
            page.MediaBox = [min(left, right) - wide, min(bottom, top) - high, max(left, right) + wide, max(bottom, top) + high]
        except (ValueError, TypeError, AttributeError):
            pass
    for key in ("/OCProperties", "/AcroForm"):
        if key in pdf.Root:
            del pdf.Root[key]
    pdf.save(name)
    run = subprocess.run(["pdftotext", "-raw", "-enc", "UTF-8", name, "-"], capture_output=True, check=True)
    return run.stdout.decode("utf-8", "replace").split("\f")[:-1]


def value_of(value):
    if isinstance(value, pikepdf.Array):
        return ", ".join(value_of(item) for item in value)
    if isinstance(value, pikepdf.Name):
        return str(value)[1:]
    return one_line(value)


def field(item):
    names, found, group = [], {}, item
    while isinstance(group, pikepdf.Dictionary) and len(names) < 20:
        names += [str(group.T)] if "/T" in group else []
        for key in ("/FT", "/Ff", "/V"):
            if key in group:
                found.setdefault(key, group[key])
        group = group.get("/Parent")
    kind, flags, value = found.get("/FT"), int(found.get("/Ff", 0)), found.get("/V")
    if not names or (kind == "/Btn" and flags & 1 << 16):
        return None
    label = f"[field {one_line('.'.join(reversed(names)))}]"
    if kind == "/Tx" and flags & 1 << 13:
        return f"{label} (a password)"
    if kind == "/Sig":
        return f"{label} (signed) {one_line(value.get('/Name'))}".strip() if value is not None else f"{label} (not signed)"
    if isinstance(value, pikepdf.Stream):
        value = pikepdf.String(value.read_bytes())
    return f"{label} {value_of(value)}".strip()


def extras(page):
    lines = []
    for item in page.get("/Annots", []):
        kind = str(item.get("/Subtype"))[1:]
        if kind == "Widget":
            lines.append(field(item))
        elif kind == "Link" and "/URI" in item.get("/A", {}) and not re.fullmatch(r"af://n\d+", one_line(item.A.URI)):
            lines.append(f"[link] {one_line(item.A.URI)}")
        elif kind in COMMENTS.split() and one_line(item.get("/Contents")):
            author = one_line(item.get("/T"))
            lines.append(f"[comment] {author + ': ' if author else ''}{one_line(item.Contents)}")
    return [line for line in dict.fromkeys(lines) if line]


def size(page):
    left, bottom, right, top = (Decimal(str(side)) for side in page.mediabox)
    sides = " x ".join(f"{round(abs(side), 2).normalize():f}" for side in (right - left, top - bottom))
    turned = page.obj.get("/Rotate", 0)
    contents = page.obj.get("/Contents", [])
    parts = [contents] if isinstance(contents, pikepdf.Stream) else contents
    content = b"".join(part.read_bytes() + b"\n" for part in parts)
    return f"{sides}{f' turned {turned}' if turned else ''}, content {sha(content)}"


def bookmarks(item, depth=0):
    while item is not None:
        yield f"{'  ' * depth}- {one_line(item.get('/Title'))}"
        yield from bookmarks(item.get("/First"), depth + 1)
        item = item.get("/Next")


def attached(file):
    name = one_line(file.get("/UF", file.get("/F"))) or "(without a name)"
    files = file.get("/EF", {})
    stream = files.get("/F", files.get("/UF"))
    return f"{name} {sha(stream.read_bytes())}" if stream is not None else f"{name} (its content is not in the file)"


def attachments(pdf):
    names = pdf.Root.get("/Names", {}).get("/EmbeddedFiles")
    if names is not None:
        yield from (attached(file) for _, file in pikepdf.NameTree(names).items())
    for page in pdf.pages:
        for item in page.get("/Annots", []):
            if item.get("/Subtype") == "/FileAttachment" and "/FS" in item:
                yield attached(item.FS)


def properties(pdf):
    skipped = {"/CreationDate", "/ModDate", "/Producer", "/Creator", "/Trapped"}
    info = pdf.trailer.get("/Info", {})
    lines = [f"{key[1:]}: {one_line(value)}" for key, value in info.items() if key not in skipped and one_line(value)]
    yield from sorted(lines, key=lambda line: line.encode("utf-16-be"))
    if pdf.is_encrypted:
        bits = int(pdf.trailer.Encrypt.P)
        denied = [action for bit, action in ((4, "print"), (8, "change"), (16, "copy"), (32, "comment")) if not bits & bit]
        yield from [f"Not allowed: {', '.join(denied)}"] if denied else []


def section(title, lines):
    lines = list(lines)
    return ["", f"== {title}", *lines] if lines else []


def reference(path):
    with pikepdf.open(path) as pdf, tempfile.TemporaryDirectory() as folder:
        root = pdf.Root
        after = [
            *section("Bookmarks", bookmarks(root.get("/Outlines", {}).get("/First"))),
            *section("Attachments", attachments(pdf)),
            *section("Properties", properties(pdf)),
            *section("Pages", [size(page) for page in pdf.pages]),
        ]
        over = [extras(page) for page in pdf.pages]
        texts = texts_of(pdf, str(Path(folder, "copy.pdf")))
    pages = []
    for text, lines in zip(texts, over, strict=True):
        pages += ["", "== Page", *([text.replace("\n", " ")] if text.strip() else []), *lines]
    return pages[1:] + after


if __name__ == "__main__":
    main(reference, tidy, IN_PLACE)
