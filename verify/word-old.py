"""Compares with Apache POI, which gives the text and its formats. The tables of notes, headers and boxes are read here."""

import re
import struct

import common
import olefile
from ole import parts, poi, properties
from word_old_formats import Formats, tidy

HEADERS = ["header of even pages", "header", "footer of even pages", "footer", "header of the first page", "footer of the first page"]
CHANGES = {"deleted": ("[-", "-]"), "inserted": ("{+", "+}"), "-": ("", "")}
LINK = re.compile(r'\s*HYPERLINK\s+(?:\\[hn]\s+)*"([^"]*)"', re.I)


class Document:
    def __init__(self, path):
        self.lines = poi(path)
        with olefile.OleFileIO(path) as file:
            self.head = file.openstream("WordDocument").read()
            flags = struct.unpack_from("<H", self.head, 10)[0]
            self.table = file.openstream("1Table" if flags & 0x200 else "0Table").read()
        self.letters = []
        self.paragraphs = []
        self.parents = {}
        self.choices = {int(place): text for kind, place, text in self.lines if kind == "form"}
        self.style_ids = self.read_styles()
        for kind, place, text in self.lines:
            if kind == "paragraph":
                self.paragraphs.append((*map(int, place.split(" ")), text))
            elif kind == "style":
                self.parents[place] = text
            elif kind == "run":
                start, end, change, special, data, *symbol = place.split(" ", 6)
                for index in range(int(start), min(int(end), len(self.letters))):
                    self.letters[index] = (self.letters[index][0], change, special == "special", data == "data", symbol)
            elif kind == "text":
                units = text.encode("utf-16-le", "surrogatepass")
                letters = [units[at : at + 2].decode("utf-16-le", "surrogatepass") for at in range(0, len(units), 2)]
                self.letters = [(letter, "-", False, False, []) for letter in letters]
        self.marks = {}
        for number, label, size in ((2, "footnote", 2), (46, "endnote", 2), (4, "comment", 30)):
            for index, place in enumerate(self.places(number, size)[0][:-1]):
                self.marks[place] = f"[{label} {index + 1}]"
        self.section_ends = {place - 1 for place in self.places(6, 12)[0]}

    def read_styles(self):
        """The number that a style has in every language. POI only gives its name."""
        data = self.bytes_of(1)
        ids, at = {}, 2 + struct.unpack_from("<H", data)[0] if data else 0
        for index in range(5000):
            if at + 4 > len(data):
                break
            size, number = struct.unpack_from("<HH", data, at)
            if size:
                ids[str(index)] = number & 0xFFF
            at += 2 + size
        return ids

    def bytes_of(self, number):
        start, size = struct.unpack_from("<II", self.head, 154 + number * 8)
        return self.table[start : start + size]

    def places(self, number, size):
        data = self.bytes_of(number)
        count = max(0, (len(data) - 4) // (4 + size))
        at = (count + 1) * 4
        return (list(struct.unpack_from(f"<{count + 1}I", data)) if data else [], [data[at + i * size : at + (i + 1) * size] for i in range(count)])

    def story(self, index):
        lengths = struct.unpack_from("<8I", self.head, 76)
        return sum(lengths[:index]), sum(lengths[: index + 1])

    def fields(self, start, end):
        """What is hidden, and the text that takes the place of the signs of links."""
        hidden, shown, stack = set(), {}, []
        for at in range(start, end):
            letter = self.letters[at][0]
            if letter == "\x13":
                stack.append([at, None, None])
            elif letter == "\x01" and stack and self.letters[at][3]:
                stack[-1][2] = stack[-1][2] or self.choices.get(at)
            elif letter == "\x14" and stack:
                stack[-1][1] = stack[-1][1] or at
            elif letter == "\x15" and stack:
                begin, middle, choice = stack.pop()
                middle = middle or at
                hidden.update(range(begin, middle))
                if choice:
                    shown[at] = choice
                code, result = ("".join(self.letters[i][0] for i in range(*ends)) for ends in ((begin + 1, middle), (middle + 1, at)))
                if common.page_number(code, result):
                    hidden.update(range(begin, at))
                    shown[at] = "[number]"
                link = LINK.match(code)
                if link and link[1] and middle < at - 1:
                    shown[middle] = "["
                    shown[at] = f"]({link[1]})".replace("\\\\", "\\")
        return hidden, shown

    def show(self, start, end):
        """The paragraphs between two places, as their facts and their text."""
        hidden, shown = self.fields(start, end)
        pieces, facts, keep = [], [], False
        for begin, stop, *found in self.paragraphs:
            for at in range(max(begin, start), min(stop, end)):
                letter, change, special, data, symbol = self.letters[at]
                if at in hidden or letter in "\x13\x14\x15":
                    text = "" if at in hidden else shown.get(at, "")
                elif letter in "\r\x07" or letter == "\x0c" and at in self.section_ends:
                    if letter == "\r" and change != "-":
                        pieces.append((change, "¶"))
                    yield found, letter, self.join(pieces)
                    pieces, keep = [], False
                    continue
                else:
                    facts, keep = found, True
                    text = self.marks.get(at, "") + self.show_letter(letter, special, data, symbol)
                if text:
                    pieces.append((change, text))
        if keep:
            yield facts, "", self.join(pieces)

    @staticmethod
    def show_letter(letter, special, data, symbol):
        if letter in "\x0b\x0c\x0e":
            return "\n"
        if letter in "\x1e\x1f":
            return "\u2011" if letter == "\x1e" else ""
        if symbol:
            return f"[symbol {symbol[1]} {symbol[0]}]"
        if special:
            if letter == "\x01":
                return "" if data else "[picture]"
            if letter == "\x08":
                return "[drawing]"
            return letter if letter >= " " else ""
        return letter

    @staticmethod
    def join(pieces):
        text, last = "", "-"
        for change, part in pieces:
            if change != last:
                text += CHANGES[last][1] + CHANGES[change][0]
                last = change
            text += part
        # Some letters are in two halves.
        return (text + CHANGES[last][1]).encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")

    def prefix(self, facts):
        _, _, _, number, level, style = facts
        # The limit is for loops.
        for _ in range(20):
            if 1 <= self.style_ids.get(style, 0) <= 9:
                return "#" * self.style_ids[style] + " "
            style = self.parents.get(style)
        return "  " * min(level, 8) + "- " if 0 < number <= 0x7FF else ""

    def lines_of(self, start, end):
        items = [(facts[0], facts[1], facts[2] or letter == "\x07", (self.prefix(facts) + text).split("\n")) for facts, letter, text in self.show(start, end)]
        for before, (index, item) in zip(items, enumerate(items[1:], 1)):
            # POI does not say where a row ends in a table inside another. It is the empty paragraph after a cell.
            if item[0] > 1 and item[0] == before[0] and before[2] and not item[2] and item[3] == [""]:
                items[index] = (item[0], True, *item[2:])
        return self.nest(items, 0)

    def nest(self, items, depth):
        """Tables are rows with the lines of each cell, which can have others inside."""
        lines, index = [], 0
        while index < len(items):
            if items[index][0] <= depth:
                lines += items[index][3]
                index += 1
                continue
            stop = index
            while stop < len(items) and items[stop][0] > depth:
                stop += 1
            row, cell = [], []
            for item in [*items[index:stop], None]:
                is_end = item is None or item[0] == depth + 1 and item[1]
                if is_end:
                    if cell:
                        row.append(cell)
                    if row or item:
                        lines.append("| " + " | ".join("<br>".join(self.nest(part, depth + 1)) for part in row) + " |")
                    row, cell = [], []
                    continue
                cell.append(item)
                if item[0] == depth + 1 and item[2]:
                    row.append(cell)
                    cell = []
            index = stop
        return lines

    def stories(self, story, number, size, label):
        base, limit = self.story(story)
        if base == limit:
            return
        places = self.places(number, size)[0]
        for index, (start, end) in enumerate(zip(places[:-2], places[1:-1])):
            end = min(limit, base + end)
            if base + start < end:
                lines = self.lines_of(base + start, end)
                if len(lines) > 1 and lines[-1] == "":
                    lines.pop()
                name = label(index)
                if name and (story not in (2, 6, 7) or any(line.strip() for line in lines)):
                    yield f"{name} " + lines[0].lstrip()
                    yield from lines[1:]


def reference(path):
    document = Document(path)
    yield from document.lines_of(*document.story(0))
    names, data = [], document.bytes_of(36)
    while data:
        size = struct.unpack_from("<H", data)[0] * 2
        names.append(data[2 : 2 + size].decode("utf-16-le"))
        data = data[2 + size :]
    authors = [names[number] if (number := struct.unpack_from("<H", item, 20)[0]) < len(names) else "" for item in document.places(4, 30)[1]]
    sections = {
        "Footnotes": document.stories(1, 3, 0, lambda index: f"[footnote {index + 1}]"),
        "Endnotes": document.stories(5, 47, 0, lambda index: f"[endnote {index + 1}]"),
        "Comments": document.stories(4, 5, 0, lambda index: f"[comment {index + 1}] {authors[index]}:"),
        "Headers and footers": document.stories(2, 11, 0, lambda index: index >= 6 and f"[{HEADERS[index % 6]}]"),
        "Text boxes": [*document.stories(6, 56, 22, lambda index: "[text box]"), *document.stories(7, 58, 22, lambda index: "[text box]")],
    }
    for title, lines in sections.items():
        lines = list(lines)
        if lines:
            yield from ["", f"== {title}", *lines]
    lines = list(Formats(document).lines())
    if lines:
        yield from ["", "== Formats", *lines]
    yield from properties(document.lines)
    yield from parts(path)


if __name__ == "__main__":
    common.main(reference, tidy)
