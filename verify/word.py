"""Compares with python-docx: `pip install python-docx`."""

import posixpath

import common
import docx
import tables
from docx.oxml.ns import qn
from equations import equation
from graphics import graphic_lines
from properties import zip_parts
from word_formats import Formats
from word_styles import style_lines

SKIP = {qn(f"w:{name}") for name in "pPr rPr tblPr tcPr sectPr sdtPr instrText delInstrText".split()}
MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
MATH = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
W = qn("w:p")[:-1]
# What the result of a field can have.
RESULTS = ["t", "delText", "drawing", "pict", "object"]
RESULT_TAGS = {qn(f"w:{name}") for name in RESULTS}
GRAPHICS = {qn(f"w:{name}") for name in ("drawing", "pict", "object")}
SECTIONS = {"header": "Header", "footer": "Footer", "footnotes": "Footnotes", "endnotes": "Endnotes", "comments": "Comments"}


def reference(path):
    document = docx.Document(path)
    part = document.part
    # python-docx adds some of its own if there are none.
    has_styles = any(rel.reltype.endswith("/styles") for rel in part.rels.values())
    formats = Formats(document)
    yield from Reader(document, part).blocks(document.element)
    formats.read(document.element.body)
    rels = [rel for rel in part.rels.values() if not rel.is_external and rel.reltype.split("/")[-1] in SECTIONS]
    elements = [document.element]
    for rel in sorted(rels, key=lambda rel: str(rel.target_part.partname)):
        target, kind = rel.target_part, rel.reltype.split("/")[-1]
        element = getattr(target, "element", None)
        if element is None:
            element = docx.oxml.parse_xml(target.blob)
        elements.append(element)
        lines = list(Reader(document, target).section(kind, element))
        if any(line.strip() for line in lines):
            yield from ["", f"== {SECTIONS[kind]} ({str(target.partname)[1:]})", *lines]
            if kind != "comments":
                formats.read(element)
    if lines := list(formats.lines()):
        yield from ["", "== Formats", *lines]
    if styles := has_styles and style_lines(document.styles, elements):
        yield from ["", "== Styles", *styles]
    yield from zip_parts(path)


def signs_of(element, properties, *changes):
    """The signs of the first of these changes that the properties of an element have."""
    for change in changes:
        if element.xpath(f"{properties}/{change}"):
            return ("[-", "-]") if change in ("w:del", "w:moveFrom") else ("{+", "+}")
    return None


class Reader:
    def __init__(self, document, part):
        self.styles = {style.get(qn("w:styleId")): style for style in document.styles.element.style_lst}
        self.document = document
        self.rels = part.rels
        self.row_signs = None
        self.numbers, self.before, self.after = {}, {}, {}
        self.folder = posixpath.dirname(str(part.partname))

    def section(self, kind, root):
        if kind in ("header", "footer"):
            yield from self.blocks(root)
        marks = self.document.element.xpath(f"//w:{kind[:-1]}Reference/@w:id")
        place = lambda item: marks.index(item.get(qn("w:id"))) if item.get(qn("w:id")) in marks else len(marks)
        for item in sorted(root.iterchildren(qn("w:footnote"), qn("w:endnote"), qn("w:comment")), key=place):
            if item.get(qn("w:type"), "normal") != "normal":
                continue
            label = f"[{kind[:-1]}]" + (f" {item.get(qn('w:author'), '')}:" if kind == "comments" else "")
            lines = list(self.blocks(item))
            yield f"{label} {lines[0].lstrip()}" if lines else label
            yield from lines[1:]

    def children(self, element):
        for item in element.iterchildren("*"):
            if item.tag in SKIP:
                continue
            if item.tag == f"{MC}AlternateContent":
                choice = item.find(f"{MC}Choice")
                choice = item.find(f"{MC}Fallback") if choice is None else choice
                if choice is not None:
                    yield from self.children(choice)
            else:
                yield item

    def blocks(self, element):
        for item in self.children(element):
            if item.tag == qn("w:p"):
                yield from self.paragraph(item)
            elif item.tag == qn("w:tbl"):
                yield from self.table(item)
            else:
                yield from self.blocks(item)

    def find_all(self, element, tag):
        for item in self.children(element):
            if item.tag == tag:
                yield item
            elif item.tag not in (qn("w:tbl"), qn("w:p")):
                yield from self.find_all(item, tag)

    def table(self, element):
        rows, signs = [], []
        for row in self.find_all(element, qn("w:tr")):
            outer, self.row_signs = self.row_signs, signs_of(row, "./w:trPr", "w:ins", "w:del")
            rows.append(list(self.cells(row)))
            signs.append(self.row_signs or ("", ""))
            self.row_signs = outer
        for (start, end), line in zip(signs, tables.show(rows)):
            yield start + line + end

    def cells(self, row):
        start = int(next(iter(row.xpath("./w:trPr/w:gridBefore/@w:val")), 0))
        for cell in self.find_all(row, qn("w:tc")):
            end = start + (int(next(iter(cell.xpath("./w:tcPr/w:gridSpan/@w:val")), 1)) or 1)
            is_below = bool(cell.xpath("./w:tcPr/w:vMerge[not(@w:val='restart')]"))
            yield start, end, is_below, "<br>".join(self.blocks(cell))
            start = end

    def paragraph(self, element):
        boxes = []
        self.read_fields(element)
        text = self.prefix(element) + self.inline(element, boxes)
        signs = signs_of(element, "./w:pPr/w:rPr", "w:del", "w:moveFrom", "w:ins", "w:moveTo")
        if signs and signs != self.row_signs:
            start, end = signs
            text = f"{text[:-2]}¶{end}" if text.endswith(end) else f"{text}{start}¶{end}"
        yield from text.split("\n")
        yield from boxes

    def inline(self, element, boxes):
        return "".join(self.before.get(item, "") + self.piece(item, boxes) + self.after.get(item, "") for item in self.children(element))

    def read_fields(self, paragraph):
        """What to show for the texts that are a number of page, and around the ones that are a link."""
        for code, results in fields(paragraph):
            texts = [item for item in results if item.tag == qn("w:t")]
            if common.page_number(code, "".join(map(text_of, texts))):
                self.numbers.update({text: "" for text in texts} | {texts[0]: "[number]"})
            url = common.link(code)
            if url and results:
                self.before[results[0]] = "["
                self.after[results[-1]] = f"]({url})"

    def piece(self, item, boxes):
        name = item.tag.removeprefix(W)
        if name in ("t", "delText") or item.tag == f"{MATH}t":
            return self.numbers.get(item, "".join(item.xpath("text()")))
        shown = equation(item, lambda part: self.inline(part, boxes))
        if shown is not None:
            return shown
        fixed = {"tab": "\t", "ptab": "\t", "br": "\n", "cr": "\n", "noBreakHyphen": "\u2011"}
        if name in fixed:
            return fixed[name]
        if name == "ffData":
            return form_field(item)
        if name == "sym":
            return f"[symbol {item.get(qn('w:font'))} {item.get(qn('w:char'))}]"
        if name in ("footnoteReference", "endnoteReference", "commentReference"):
            return f"[{name.removesuffix('Reference')}]"
        if name == "p":
            boxes.extend(self.paragraph(item))
            return ""
        if name == "tbl":
            boxes.extend(self.table(item))
            return ""
        linked = ""
        if name in ("drawing", "pict", "object"):
            found = self.linked(item)
            linked = "".join(f"[{part}]" for part in dict.fromkeys(rel.target_ref if rel.is_external else common.short_name(rel.target_part) for rel in found))
            boxes.extend(graphic_lines(found))
        text = self.inline(item, boxes)
        if name in ("ins", "moveTo"):
            return "{+" + text + "+}" if text else ""
        if name in ("del", "moveFrom"):
            return "[-" + text + "-]" if text else ""
        if name == "hyperlink":
            rel = self.rels.get(item.get(qn("r:id")))
            place = f"#{item.get(qn('w:anchor'))}" if item.get(qn("w:anchor")) else ""
            return f"[{text}]({rel.target_ref}{place})" if rel is not None and rel.is_external else text
        return linked + text

    def linked(self, drawing):
        found = []
        for item in drawing.iterdescendants("*"):
            for name in ("r:embed", "r:link", "r:id", "r:dm"):
                rel = self.rels.get(item.get(qn(name)))
                if rel is not None:
                    found.append(rel)
        return found

    def prefix(self, paragraph):
        first = lambda element, path: next(iter(element.xpath(path)), None)
        style = self.styles.get(first(paragraph, "./w:pPr/w:pStyle/@w:val"))
        number = first(paragraph, "./w:pPr/w:numPr/w:numId/@w:val")
        while style is not None:
            name = (first(style, "./w:name/@w:val") or "").lower()
            if name[:-1] == "heading " and name[-1] in "123456789":
                return "#" * int(name[-1]) + " "
            number = number or first(style, "./w:pPr/w:numPr/w:numId/@w:val")
            style = self.styles.get(first(style, "./w:basedOn/@w:val"))
        if number in (None, "0"):
            return ""
        return "  " * int(first(paragraph, "./w:pPr/w:numPr/w:ilvl/@w:val") or 0) + "- "


def text_of(item):
    return "".join(item.xpath("text()"))


def own_parts(paragraph, names):
    """The elements with these names, without the ones in a text box, or in a copy for programs that are older."""
    for item in paragraph.iter(*(qn(f"w:{name}") for name in names)):
        outer = list(item.iterancestors())
        outer = outer[: outer.index(paragraph)]
        is_copy = any(parent.tag == f"{MC}Fallback" and parent.getparent().find(f"{MC}Choice") is not None for parent in outer)
        if not is_copy and not any(parent.tag in GRAPHICS for parent in outer):
            yield item


def fields(paragraph):
    """The code of each field, and the texts and pictures of its result."""
    stack = []
    for simple in own_parts(paragraph, ["fldSimple"]):
        yield simple.get(qn("w:instr"), ""), list(own_parts(simple, RESULTS))
    for item in own_parts(paragraph, ["fldChar", "instrText", "delInstrText", *RESULTS]):
        kind = item.get(qn("w:fldCharType"))
        if kind == "begin":
            stack.append(["", None])
        elif kind == "separate" and stack:
            stack[-1][1] = []
        elif kind == "end" and stack:
            code, results = stack.pop()
            yield code, results or []
        elif item.tag in (qn("w:instrText"), qn("w:delInstrText")) and stack:
            stack[-1][0] += text_of(item)
        elif item.tag in RESULT_TAGS:
            for _, results in stack:
                if results is not None:
                    results.append(item)


def form_field(item):
    """What somebody chose in a check box or a list, which is not in the text."""
    first = lambda path: next(iter(item.xpath(path)), None)
    if item.find(qn("w:checkBox")) is not None:
        state = first("./w:checkBox/w:checked")
        state = first("./w:checkBox/w:default") if state is None else state
        return "☐" if state is None or state.get(qn("w:val"), "1") in ("0", "false", "off") else "☒"
    entries = item.xpath("./w:ddList/w:listEntry/@w:val")
    chosen = int(first("./w:ddList/w:result/@w:val") or first("./w:ddList/w:default/@w:val") or 0)
    return entries[chosen] if chosen < len(entries) else ""


if __name__ == "__main__":
    common.main(reference)
