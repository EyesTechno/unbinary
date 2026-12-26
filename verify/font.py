"""Compares with fontTools: pip install fonttools brotli."""

import hashlib
import logging
import struct

from fontTools.ttLib import TTFont, ttCollection

import common

logging.disable()
NAMES = [
    "Copyright", "Family", "Style", "Identifier", "Full name", "Version", "PostScript name", "Trademark",
    "Manufacturer", "Designer", "Description", "Vendor URL", "Designer URL", "License", "License URL", None,
    "Typographic family", "Typographic style", "Compatible name", "Sample text",
]


def reference(path):
    with open(path, "rb") as file:
        kind = file.read(4)
        fonts = ttCollection.TTCollection(path, lazy=True).fonts if kind == b"ttcf" else [TTFont(path, lazy=True)]
        lines = [line for font in fonts for line in font_lines(font)]
        if kind in (b"wOFF", b"wOF2"):
            file.seek(24 if kind == b"wOFF" else 28)
            meta, size, _, private, private_size = struct.unpack(">5I", file.read(20))
            for label, at, length in [("Metadata", meta, size), ("Private data", private, private_size)]:
                file.seek(at)
                if length:
                    lines.append(f"{label}: {short(file.read(length))}")
    return lines


def font_lines(font):
    names = []
    for record in sorted(font["name"].names if "name" in font else [], key=lambda record: record.nameID):
        if record.platformID == 1 and (record.platEncID, record.langID) != (0, 0):
            continue
        where = "" if record.platformID < 2 or record.langID == 0x409 else f" (language 0x{record.langID:04x})"
        label = NAMES[record.nameID] if record.nameID < len(NAMES) else None
        line = (f"{label or f'Name {record.nameID}'}{where}", record.toUnicode(errors="replace"))
        if line not in names:
            names.append(line)
    yield f"== Font: {next((text for label, text in names if label == 'Full name'), 'without a name')}"
    yield from (f"{label}: {text}" for label, text in names)
    if "head" in font:
        yield f"Revision: {number(font['head'].fontRevision)}"
        yield f"Units per em: {font['head'].unitsPerEm}"
    if "maxp" in font:
        yield f"Glyphs: {font['maxp'].numGlyphs}"
    if "OS/2" in font:
        yield f"Weight: {font['OS/2'].usWeightClass}, width: {font['OS/2'].usWidthClass}"
    for axis in font["fvar"].axes if "fvar" in font else []:
        least, usual, most = map(number, (axis.minValue, axis.defaultValue, axis.maxValue))
        yield f"Axis {axis.axisTag}: {least} to {most}, normally {usual}"
    if "cmap" in font:
        yield from characters(font)
    yield ""
    yield "== Tables"
    for tag in sorted(font.reader.keys()):
        entry = font.reader.tables[tag]
        packed = getattr(entry, "transformed", False)
        # WOFF2 has all the tables one after the other.
        content = entry.loadData(font.reader.transformBuffer) if font.flavor == "woff2" else font.reader[tag]
        yield f"{tag.rstrip()} {short(content)}{' in the short form of WOFF2' * packed}"


def characters(font):
    order = ((3, 10), (0, 6), (0, 4), (3, 1), (0, 3), (0, 2), (0, 1), (0, 0), (3, 0))
    missing = font.getGlyphOrder()[0]
    codes = sorted(code for code, glyph in (font.getBestCmap(order) or {}).items() if glyph != missing)
    yield f"Characters: {len(codes)}"
    ranges = []
    for code in codes:
        if ranges and ranges[-1][1] == code - 1:
            ranges[-1][1] = code
        else:
            ranges.append([code, code])
    for first, last in ranges:
        yield f"U+{first:04X}" + (f" to U+{last:04X}" if last > first else "")


def number(value):
    return common.number(round(float(value), 4) + 0.0)


def short(content):
    return f"{len(content)} bytes {hashlib.sha256(content).hexdigest()[:16]}"


if __name__ == "__main__":
    common.main(reference)
