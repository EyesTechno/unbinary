"""What the scripts for OpenDocument have in common. It reads the files with odfpy."""

import re

import common
import tables
from odf import namespaces as ns
from odf import opendocument

FIELDNS = "urn:openoffice:names:experimental:ooxml-odf-interop:xmlns:field:1.0"
NAMES = {FIELDNS: "field", ns.TEXTNS: "text", ns.TABLENS: "table", ns.OFFICENS: "office", ns.DRAWNS: "draw", ns.DCNS: "dc", ns.SVGNS: "svg", ns.STYLENS: "style", ns.PRESENTATIONNS: "presentation",
         "http://openoffice.org/2009/office": "officeooo"}
SKIP = """dc:creator dc:date office:binary-data office:event-listeners office:forms svg:desc svg:title text:note-citation
text:ruby-text text:script text:tracked-changes text:alphabetical-index-source text:bibliography-source text:illustration-index-source
text:object-index-source text:table-index-source text:table-of-content-source text:user-index-source""".split()
GROUPS = [f"table:table-{name}" for name in ("header-rows", "rows", "row-group", "header-columns", "columns", "column-group")]


# The parts of the file that is being read, by their names.
PARTS = {}


def load(path):
    PARTS.clear()
    PARTS.update(common.read_parts(path))
    return opendocument.load(path)


def name(node):
    if node.nodeType != node.ELEMENT_NODE:
        return ""
    return f"{NAMES.get(node.qname[0], '?')}:{node.qname[1]}"


def attribute(node, space, key, default=None):
    return node.attributes.get((space, key), default) if node.attributes else default


def elements(node):
    return [item for item in node.childNodes if name(item) and name(item) not in SKIP]


def find(node, wanted):
    return next((item for item in node.childNodes if name(item) == wanted), None)


def times(node, what):
    count = int(attribute(node, ns.TABLENS, f"number-{what}-repeated", 1))
    return (1, f" ({count} times)") if count > 1000 else (count, "")


def items(node, *wanted):
    for item in elements(node):
        if name(item) in wanted:
            yield item
        elif name(item) in GROUPS:
            yield from items(item, *wanted)


def pages(document):
    for page in document.masterstyles.childNodes:
        if name(page) != "style:master-page":
            continue
        for item in page.childNodes:
            found = re.fullmatch("style:(header|footer)(?:-(left|first))?", name(item))
            if not found or str(attribute(item, ns.STYLENS, "display", "true")) == "false":
                continue
            lines = Text().blocks(item)
            if any(line.strip() for line in lines):
                which = f", {found[2]}" if found[2] else ""
                yield from ["", f"== {found[1].title()} ({attribute(page, ns.STYLENS, 'name')}{which})", *lines]


def form_field(node):
    """What somebody chose in a check box or a list, which is not in the text."""
    found = {}
    for item in elements(node):
        found.setdefault(attribute(item, FIELDNS, "name"), []).append(attribute(item, FIELDNS, "value", ""))
    kind = attribute(node, FIELDNS, "type", "").split(".")[-1]
    if kind == "FORMCHECKBOX":
        return "☒" if found.get("Checkbox_Checked") == ["true"] else "☐"
    entries, chosen = found.get("Dropdown_ListEntry", []), int(found.get("Dropdown_Selected", ["0"])[0])
    return entries[chosen] if kind == "FORMDROPDOWN" and chosen < len(entries) else ""


def is_hidden(section):
    display = attribute(section, ns.TEXTNS, "display")
    return display == "none" or display == "condition" and attribute(section, ns.TEXTNS, "is-hidden") == "true"


def is_page_reference(node):
    """If it says in which page something is, and not that it is not there."""
    is_page = attribute(node, ns.TEXTNS, "reference-format") == "page" and name(node).endswith("-ref")
    return is_page and re.fullmatch(r"\s*(\d+|[ivxlcdm]+)\s*", "".join(getattr(item, "data", "?") for item in node.childNodes), re.I)


class Text:
    """Marks the inserted text with two characters that are not used, and splits it at the end."""

    START, END = "\ue000", "\ue001"

    def __init__(self, body=None):
        # The insertions that are open here, and the ones around the note, the box or the cell of this text.
        self.changes, self.open, self.around = {}, set(), set()
        self.is_hidden = self.is_index = False
        tracked = find(body, "text:tracked-changes") if body is not None else None
        for region in tracked.childNodes if tracked is not None else []:
            if name(region) == "text:changed-region":
                key = attribute(region, ns.XMLNS, "id") or attribute(region, ns.TEXTNS, "id")
                self.changes[key] = next(iter(elements(region)), None)

    def blocks(self, node, level=0):
        return [line for item in elements(node) for line in self.block(item, level)]

    def inside(self, read, node):
        """Reads what has its own paragraphs. An insertion around it does not count for their marks."""
        before, self.around = self.around, set(self.open)
        lines = read(node)
        self.around = before
        return lines

    @staticmethod
    def deleted(node):
        """Between two paragraphs, the mark of the first one is deleted too."""
        items, lines = [item for item in elements(node) if name(item) != "office:change-info"], []
        for item in items:
            lines += Text().block(item)
            if name(item) in ("text:p", "text:h") and item is not items[-1]:
                lines[-1] += "¶"
        return lines

    def block(self, item, level=0):
        kind = name(item)
        if kind in ("text:p", "text:h"):
            depth = min(9, int(attribute(item, ns.TEXTNS, "outline-level", 1))) if kind == "text:h" else 0
            text, boxes = self.line(item.childNodes, is_paragraph=True)
            if self.is_index:
                text = re.sub(r"\t(\d+|[ivxlcdm]+)$", "\t[number]", text, flags=re.I)
            return [*(("#" * depth + " " if depth else "") + text).split("\n"), *boxes]
        if kind == "text:list":
            return self.list(item, level)
        if kind == "text:numbered-paragraph":
            lines = self.blocks(item)
            return ["  " * (int(attribute(item, ns.TEXTNS, "level", 1)) - 1) + "- " + lines[0].lstrip(), *lines[1:]]
        if kind == "table:table":
            return self.table(item)
        if kind == "text:section" and not self.is_hidden and is_hidden(item):
            self.is_hidden = True
            lines = [f"[hidden] {line}" if line.strip() else line for line in self.blocks(item, level)]
            self.is_hidden = False
            return lines
        if kind == "text:index-body":
            self.is_index = True
            lines = self.blocks(item, level)
            self.is_index = False
            return lines
        if kind.startswith("draw:") or kind.startswith("text:change"):
            text, boxes = self.line([item])
            return [*(text.split("\n") if text else []), *boxes]
        return self.blocks(item, level)

    def list(self, node, level):
        lines = []
        for item in elements(node):
            if name(item) not in ("text:list-item", "text:list-header"):
                continue
            mark = "- " if name(item) == "text:list-item" else "  "
            for block in elements(item):
                if name(block) == "text:list":
                    lines += self.list(block, level + 1)
                elif name(block) == "text:h":
                    lines += self.block(block)
                else:
                    for line in self.block(block, level + 1):
                        lines.append("  " * level + mark + line)
                        mark = "  "
                mark = "  "
        return lines

    def table(self, node):
        rows, repeats, taken = [], [], {}
        for number, row in enumerate(items(node, "table:table-row")):
            cells, column = [], 0
            for cell in items(row, "table:table-cell", "table:covered-table-cell"):
                count, note = times(cell, "columns")
                text = "<br>".join(self.inside(self.blocks, cell)) + note
                width, height = (int(attribute(cell, ns.TABLENS, f"number-{what}-spanned", 1)) for what in ("columns", "rows"))
                for _ in range(count):
                    # `taken` has the last row and the end of the cell that starts in each column.
                    last, end = taken.get(column, (-1, 0))
                    if name(cell) == "table:table-cell":
                        cells.append((column, column + width, False, text))
                        taken[column] = (number + height - 1, column + width)
                    elif text or not cells or column >= cells[-1][1]:
                        is_below = last >= number
                        cells.append((column, end if is_below else column + width, is_below, text))
                    column += 1
            rows.append(cells)
            repeats.append(times(row, "rows"))
        return [line + note for line, (count, note) in zip(tables.show(rows), repeats) for _ in range(count)]

    def line(self, nodes, is_paragraph=False):
        """The text of a paragraph, and the paragraphs of the text boxes in it."""
        boxes = []
        text = "".join(self.pieces(nodes, boxes))
        if is_paragraph and self.open - self.around:
            text += self.mark("¶")
        # A space after another one, or at the start, does not count. Tabs and other elements do.
        text = re.sub("^((?:[\ue000\ue001]|\ue004[^\ue005]*\ue005)*)\ue003", r"\1", text)
        while (shorter := re.sub("([\ue003])((?:[\ue000\ue001]|\ue004[^\ue005]*\ue005)*)\ue003", r"\1\2", text)) != text:
            text = shorter
        text = re.sub("^((?:[\ue000\ue001]|\ue004[^\ue005]*\ue005)*)\ue003", r"\1", text)
        text = text.replace("\ue003", " ").replace("\ue004", "").replace("\ue005", "")
        text = text.replace(self.END + self.START, "").replace(self.START + self.END, "")
        return text.replace(self.START, "{+").replace(self.END, "+}"), boxes

    def pieces(self, nodes, boxes):
        for node in nodes:
            if name(node) in SKIP:
                continue
            if not name(node):
                yield self.mark(re.sub("[ \t\r\n]+", "\ue003", node.data))
                continue
            kind = name(node)
            change = attribute(node, ns.TEXTNS, "change-id")
            if kind == "text:tab":
                yield self.mark("\t")
            elif kind in ("text:page-number", "text:page-count") or is_page_reference(node):
                yield self.mark("[number]")
            elif kind == "text:line-break":
                yield self.mark("\n")
            elif kind == "text:s":
                yield self.mark(" " * int(attribute(node, ns.TEXTNS, "c", 1)))
            elif kind == "text:change-start":
                if name(self.changes.get(change)) == "text:insertion":
                    self.open.add(change)
            elif kind == "text:change-end":
                self.open.discard(change)
            elif kind == "text:change":
                lines = self.deleted(self.changes[change]) if change in self.changes else []
                text = "\n".join(f"[-{line}-]" if line else "" for line in lines)
                yield f"\ue004{text}\ue005" if text else ""
            elif kind == "field:fieldmark":
                yield self.mark(form_field(node))
            elif kind == "text:note":
                yield self.mark(f"[{attribute(node, ns.TEXTNS, 'note-class')}: {'<br>'.join(self.inside(self.blocks, node))}]")
            elif kind == "office:annotation":
                author = find(node, "dc:creator")
                author = "".join(item.data for item in author.childNodes) if author is not None else ""
                yield self.mark(f"[comment {author}: {'<br>'.join(self.inside(self.blocks, node))}]")
            elif kind in ("text:a", "draw:a"):
                url = attribute(node, ns.XLINKNS, "href", "")
                text = "".join(self.pieces(node.childNodes, boxes))
                yield f"\ue004[\ue005{text}\ue004]({url})\ue005" if text and url and not url.startswith("#") else text
            elif kind == "draw:frame":
                yield from self.pieces([item for item in node.childNodes if name(item).startswith(("draw:", "table:table"))][:1], boxes)
            elif kind in ("text:p", "text:h", "text:list", "table:table"):
                lines = self.inside(self.block, node)
                boxes += lines if any(line.strip() for line in lines) else []
            else:
                href = attribute(node, ns.XLINKNS, "href")
                if kind in ("draw:image", "draw:object", "draw:object-ole", "draw:plugin") and href:
                    part = href.removeprefix("./")
                    yield self.mark(f"[{common.with_checksum(part, PARTS[part]) if part in PARTS else part}]")
                yield from self.pieces(elements(node) if kind.startswith("draw:") else node.childNodes, boxes)

    def mark(self, text):
        return self.START + text + self.END if self.open and text else text
