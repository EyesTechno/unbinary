"""The formats of an old Word file, letter by letter, from the ones that Apache POI finds for each part of the text and its styles."""

import re
import struct
from bisect import bisect_right

from formatting import End, is_any, is_asian, is_seen, sections
from word_formats import OF_PARAGRAPH, ORDER, OWN_SIGN, PAPERS, SWITCHES, WRITTEN_BY_WORD, points, quote, show_letter, show_paragraph
from word_styles import decimal

COLORS = "000000 000000 0000FF 00FFFF 00FF00 FF00FF FF0000 FFFF00 FFFFFF 000080 008080 008000 800080 800000 808000 808080 C0C0C0".split()
HIGHLIGHTS = "none black blue cyan green magenta red yellow white darkBlue darkCyan darkGreen darkMagenta darkRed darkYellow darkGray lightGray".split()
UNDERLINES = {0: "none", 1: "single", 2: "words", 3: "double", 4: "dotted", 6: "thick", 7: "dash", 9: "dotDash", 10: "dotDotDash", 11: "wave"}
ALIGN = {0: "left", 1: "center", 2: "right", 3: "justify", 4: "distribute"}
IDS = {0: "Normal", 29: "footnote text", 30: "annotation text", 31: "header", 32: "footer", 33: "index heading", 35: "table of figures",
       38: "footnote reference", 39: "annotation reference", 40: "line number", 41: "page number", 42: "endnote reference", 43: "endnote text",
       65: "Default Paragraph Font", 85: "Hyperlink", 86: "FollowedHyperlink"}
IDS |= {number: f"heading {number}" for number in range(1, 10)}
IDS |= {number + 9: f"index {number}" for number in range(1, 10)} | {number + 18: f"toc {number}" for number in range(1, 10)}
# What POI does not give.
NOT_KNOWN = re.compile(
    r"(, )?(border [^,]*|no border|fill [0-9A-F]{6}[^,]*|fill none[^,]*|no fill|(?:center |right |decimal |bar )?tab at [-0-9.]+ pt(?: and [-0-9.]+ pt)*|no tabs"
    r"|space between paragraphs of this style|no space between paragraphs of this style|(?:no )?outline level( \d)?|width \d+%"
    r"|gutter [-0-9.]+ cm|header [-0-9.]+ cm|footer [-0-9.]+ cm|numbers from \d+|different first page)(?=,|$)"
)


def tidy(lines):
    """Leaves out of the formats what POI does not give."""
    kept, in_formats, page = [], False, None
    for line in lines:
        if line.startswith("== "):
            in_formats = line == "== Formats"
        elif in_formats and ": " in line:
            # A quote can also have a colon in it.
            place, colon, rest = line.rpartition('": ') if '"' in line else line.partition(": ")
            rest = NOT_KNOWN.sub("", rest).removeprefix(", ")
            if not rest:
                continue
            line = place + colon + rest
            if line.startswith("Page"):
                if rest == page:
                    continue
                page = rest
        kept.append(line)
    return kept


def values(text):
    return dict(fact.split("=", 1) for fact in text.split("|"))


def words(text):
    has = values(text)
    number = lambda key: int(has[key])
    color = COLORS[number("ico")]
    if has["cv"]:
        color = struct.pack("<I", number("cv") & 0xFFFFFFFF)
        color = "000000" if color[3] == 0xFF else color[:3].hex().upper()
    found = {key: has[key] == "true" for key in SWITCHES}
    return found | {
        "ascii": has["ascii"], "hAnsi": has["hAnsi"], "eastAsia": has["eastAsia"], "size": points(has["size"], 2), "color": color,
        "underline": UNDERLINES.get(number("underline"), f"kind {has['underline']}"), "highlight": HIGHLIGHTS[number("highlight")],
        "script": ["baseline", "superscript", "subscript"][number("script")], "spacing": points(has["spacing"], 20), "position": points(has["position"], 2),
    }


def paragraph(text):
    has = values(text)
    first = int(has["first"])
    height, rule = struct.unpack("<hh", struct.pack("<i", int(has["line"])))
    # Zero is that nobody said it.
    line = f"line {decimal((height or 240) / 240)}" if rule == 1 or height == 0 else f"line {'exactly' if height < 0 else 'at least'} {points(str(abs(height)), 20)}"
    before, after = ("auto" if sign == "1" else points(has[key], 20) for key, sign in zip(("before", "after"), has["automatic"][1:-1].split(", ")))
    return {
        "align": ALIGN.get(int(has["jc"]), has["jc"]), "bidi": has["bidi"] == "true", "left": points(has["left"], 20), "right": points(has["right"], 20),
        "first": f"hanging {points(str(-first), 20)}" if first < 0 else f"first line {points(str(first), 20)}", "before": before,
        "after": after, "line": line, **{key: has[key] == "true" for key in ("next", "together", "page", "widow")},
    }


class Formats:
    """`document` is the one of word-old.py."""

    def __init__(self, document):
        self.document = document
        self.names, self.starts, self.of_paragraph, self.runs, self.pages = {}, [], {}, {}, []
        for kind, place, text in document.lines:
            if kind == "no formats":
                raise ValueError(text)
            if kind == "style name":
                self.names[place] = IDS.get(document.style_ids.get(place), text)
            if kind == "section":
                self.pages.append((int(place.split()[0]), [int(size) for size in text[1:-1].split(",")]))
            if kind in ("paragraph format", "run format"):
                start, end, *more, whose = place.split()
                holder = self.of_paragraph if kind == "paragraph format" else self.runs
                holder.setdefault((int(start), int(end), *more), {})[whose] = text
        self.words = [None] * len(document.letters)
        for (start, end, style), found in self.runs.items():
            item = (style, words(found["own"]), words(found["style"]))
            for at in range(start, min(end, len(self.words))):
                self.words[at] = item
        self.paragraphs = []

    def lines(self):
        document = self.document
        stories = {name: document.story(index) for index, name in enumerate("main footnotes headers macros comments endnotes boxes others".split())}
        self.read(*stories["main"])
        places = document.places(11, 0)[0]
        if len(places) > 6:
            self.read(min(stories["headers"][1], stories["headers"][0] + places[6]), stories["headers"][1])
        for name in ("footnotes", "endnotes", "boxes", "others"):
            self.read(*stories[name])
        yield from self.page_lines()
        common, rest = sections(self.paragraphs, ORDER, OF_PARAGRAPH, {"style"})
        yield from common
        yield from (line for _, lines in rest for line in lines)

    def read(self, start, end):
        document = self.document
        fields, letters = [], []
        by_place = {(begin, stop): found for (begin, stop), found in self.of_paragraph.items()}
        for begin, stop, _, _, _, number, _, style in document.paragraphs:
            for at in range(max(begin, start), min(stop, end)):
                letter, change, special, data, symbol = document.letters[at]
                if letter == "\x13":
                    fields.append(["", False, False])
                elif letter == "\x14" and fields:
                    fields[-1][1] = True
                elif letter == "\x15" and fields:
                    fields.pop()
                if change == "deleted" or symbol:
                    continue
                letter = {"\x0b": " ", "\x0c": " ", "\x0e": " ", "\x1e": "\u2011"}.get(letter, letter)
                if letter < " ":
                    continue
                if any(not has_result for _, has_result, _ in fields):
                    fields[-1][0] += letter
                    continue
                counted = next((field for field in fields if re.match(r"\s*(page|numpages|sectionpages|pageref)\b", field[0], re.I)), None)
                if counted:
                    letter, counted[2] = "" if counted[2] else "[number]", True
                letters += [(one, at) for one in letter]
            if stop > end or stop <= start:
                continue
            # A page can also end in the middle of a paragraph.
            if stop < end and document.letters[stop - 1][0] not in "\r\x07" and stop - 1 not in document.section_ends:
                continue
            # What POI says of a paragraph without a style.
            style = "0" if style == "-1" else style
            self.add(by_place[begin, stop], style, int(number), begin, letters)
            letters = []
        self.paragraphs.append(End())

    def add(self, formats, style, number, begin, letters):
        name = self.names.get(style, "Normal")
        depth = next(item[2] for item in self.document.paragraphs if item[0] == begin) if letters else 0
        if WRITTEN_BY_WORD.fullmatch(name) or not any(is_seen(letter) for letter, _ in letters):
            return
        before, after = paragraph(formats["style"]), paragraph(formats["own"])
        if 0 < number <= 0x7FF:
            after |= {key: before[key] for key in ("left", "first")}
        before, after = show_paragraph(before), show_paragraph(after)
        own = {key: text for key, text in after.items() if text != before[key]}
        if style != "0":
            own["style"] = f"style {name}"
        before["style"] = f"style {name}"
        family, parent = [], style
        while parent in self.names and len(family) < 20:
            family.append(self.names[parent])
            parent = self.document.parents.get(parent)
        is_heading = any(re.fullmatch("heading [1-9]", item, re.I) for item in family)
        ignored = {"style"} if is_heading or name.lower() in OWN_SIGN or name.lower().startswith("annotation ") else set()
        found, asian_before, last = [], None, None
        for letter, at in letters:
            words_style, whole, base = self.words[at]
            if last is not self.words[at]:
                asian_before = None
            last = self.words[at]
            asian = asian_before if is_any(letter) else is_asian(letter)
            asian_before = asian
            shape = "a" if is_any(letter) else letter
            says, has = ({"cs_font": ""} | item for item in (base, whole))
            says, has = show_letter(says, shape, False), show_letter(has, shape, False)
            of_letter = {key: text for key, text in has.items() if text != says[key]}
            label = self.names.get(words_style, "Default Paragraph Font")
            if words_style != "10" and label != "Default Paragraph Font" and label.lower() not in OWN_SIGN and not label.lower().startswith("annotation "):
                of_letter["character"] = f"style {label}"
            hidden = {"eastAsia"} if asian is False else {"font"} if asian else {"font", "eastAsia"}
            found.append((letter, of_letter, says, hidden))
        self.paragraphs.append((name + (" (tables)" if depth else ""), own, before, ignored, found))

    def page_lines(self):
        document, last = self.document, None
        limit = document.story(0)[1]
        for index, (start, sizes) in enumerate(self.pages):
            width, height, top, bottom, left, right, columns = sizes
            show = lambda twips: f"{round(twips / 20 * (2.54 / 72), 2) + 0.0:.2f}".rstrip("0").rstrip(".").replace("-0", "0", twips > -3)
            paper = f"{show(width)} × {show(height)} cm"
            for size, label in PAPERS.items():
                for sides, turned in ((size, ""), (size[::-1], " landscape")):
                    if all(abs(float(show(a)) - b) < 0.05 for a, b in zip((width, height), sides)):
                        paper = label + turned
            margins = [show(side) for side in (top, bottom, left, right)]
            text = f"{paper}, margins " + (f"{margins[0]} cm" if len(set(margins)) == 1 else ", ".join(f"{side} {size} cm" for side, size in zip(("top", "bottom", "left", "right"), margins)))
            text += f", {columns} columns" if columns > 1 else ""
            if text != last:
                end = self.pages[index + 1][0] if index + 1 < len(self.pages) else limit
                first = next((line.strip() for line in "".join(self.text(start, min(end, limit))).split("\r") if line.strip()), "")
                yield f"Page from {quote(first)}: {text}" if last and first else f"Page: {text}"
            last = text

    def text(self, start, end):
        hidden, _ = self.document.fields(start, end)
        for at in range(start, end):
            letter, change, *_, symbol = self.document.letters[at]
            if letter in "\r\x07":
                yield "\r"
            elif at not in hidden and change != "deleted" and not symbol:
                yield " " if letter in "\x0b\x0c\x0e" else letter if letter >= " " else ""
