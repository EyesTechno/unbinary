"""Compares with python-pptx: `pip install python-pptx`."""

import common
import pptx
import tables
from equations import equation
from graphics import graphic_lines
from lxml import etree
from pptx.oxml.ns import qn
from properties import zip_parts
from slide_formats import SlideFormats

SKIP = {qn(f"a:{name}") for name in "pPr rPr endParaRPr tcPr tblPr".split()}
MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
MATH = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
MODERN = "{http://schemas.microsoft.com/office/powerpoint/2018/8/main}"
NUMBER, DATE = "[slide number]", "[date]"


def reference(path):
    presentation = pptx.Presentation(path)
    authors = {}
    for rel in presentation.part.rels.values():
        if rel.reltype.split("/")[-1] in ("commentAuthors", "authors"):
            authors |= {item.get("id"): item.get("name", "") for item in etree.fromstring(rel.target_part.blob)}
    formats = SlideFormats(presentation)
    for index, slide in enumerate(presentation.slides):
        if index:
            yield ""
        lines = list(Reader(slide.part).slide(slide, authors))
        formats.read(slide, "Formats of the slide" + lines[0].removeprefix("== Slide").removesuffix(" (hidden)"))
        yield from lines
    yield from formats.lines()
    yield from zip_parts(path)


def label(text, lines):
    lines = list(lines)
    return [text + lines[0].lstrip(), *lines[1:]] if lines else [text.rstrip()]


class Reader:
    def __init__(self, part):
        self.rels = part.rels

    def slide(self, slide, authors):
        shapes = list(self.shapes(slide.element.cSld.spTree))
        title = next((item for item in shapes if self.kind(item) in ("title", "ctrTitle") and self.text(item)), None)
        name = f": {'<br>'.join(self.text(title))}" if title is not None else ""
        yield f"== Slide{name}" + (" (hidden)" if slide.element.get("show") in ("0", "false") else "")
        background = slide.element.cSld.find(qn("p:bg"))
        if background is not None:
            yield from self.linked([background])
        for shape in shapes:
            yield from self.shape(shape, shape is title)
            names = [item.get(qn(name)) for item in shape.iterdescendants("*") for name in ("r:embed", "r:link", "r:id", "r:dm")]
            yield from graphic_lines(self.rels[name] for name in names if name in self.rels)
        for rel in sorted(slide.part.rels.values(), key=lambda rel: "/comments" in rel.reltype):
            kind = rel.reltype.split("/")[-1]
            if kind == "notesSlide":
                notes = Reader(rel.target_part)
                tree = rel.target_part.notes_slide.element.cSld.spTree
                lines = [line for shape in notes.shapes(tree) for line in notes.shape(shape)]
                if lines:
                    yield from label("[notes] ", lines)
            elif kind == "comments":
                yield from self.comments(etree.fromstring(rel.target_part.blob), authors)

    def comments(self, root, authors):
        for item in root.iter(qn("p:cm"), f"{MODERN}cm", f"{MODERN}reply"):
            text = item.findtext(qn("p:text"))
            body = item.find(f"{MODERN}txBody")
            lines = text.split("\n") if text is not None else self.paragraphs(body) if body is not None else []
            kind = "reply" if item.tag.endswith("reply") else "comment"
            yield from label(f"[{kind}] {authors.get(item.get('authorId'), '')}: ", lines)

    def children(self, element):
        for item in element.iterchildren("*"):
            if item.tag == f"{MC}AlternateContent":
                choice = item.find(f"{MC}Choice")
                choice = item.find(f"{MC}Fallback") if choice is None else choice
                if choice is not None:
                    yield from self.children(choice)
            elif item.tag not in SKIP:
                yield item

    def shapes(self, tree):
        for item in self.children(tree):
            if item.tag == qn("p:grpSp"):
                yield from self.shapes(item)
            else:
                yield item

    def kind(self, shape):
        found = shape.xpath("./*/p:nvPr/p:ph/@type")
        return found[0] if found else None

    def shape(self, shape, is_title=False):
        if shape.tag == qn("p:sp"):
            yield from self.linked([item for item in shape.iterchildren("*") if item.tag != qn("p:txBody")])
            if not is_title:
                yield from self.text(shape)
        else:
            yield from self.linked([shape])
            for table in shape.iter(qn("a:tbl")):
                yield from tables.show([list(self.cells(row)) for row in table.tr_lst])

    def cells(self, row):
        for column, cell in enumerate(row.tc_lst):
            text = "<br>".join(self.paragraphs(cell))
            # Under the one before it.
            if cell.hMerge and column > 0 and not text:
                continue
            others = row.tc_lst[column + 1 :]
            width = 1 + next((i for i, other in enumerate(others) if not other.hMerge or other.text.strip()), len(others))
            yield column, column + width, cell.vMerge, text

    def linked(self, elements):
        found = []
        for item in (item for element in elements for item in element.iterdescendants("*")):
            for name in ("r:embed", "r:link", "r:id"):
                self.add(found, item.get(qn(name)))
            self.add(found, item.get(qn("r:id").replace("}id", "}dm")))
        if found:
            yield "".join(f"[{part}]" for part in dict.fromkeys(found))

    def add(self, found, name):
        rel = self.rels.get(name)
        if rel is not None:
            found.append(rel.target_ref if rel.is_external else common.short_name(rel.target_part))

    def text(self, shape):
        body = shape.find(qn("p:txBody"))
        lines = list(self.paragraphs(body)) if body is not None else []
        return lines if any(line.strip() and line not in (NUMBER, DATE) for line in lines) else []

    def paragraphs(self, body):
        for item in body.iter(qn("a:p")):
            level = item.xpath("string(./a:pPr/@lvl)") if hasattr(item, "add_r") else ""
            yield from ("  " * int(level or 0) + self.inline(item)).split("\n")

    def inline(self, element):
        text, last = "", None
        for item in self.children(element):
            field = item.get("type", "") if item.tag == qn("a:fld") else ""
            if item.tag in (qn("a:t"), f"{MATH}t"):
                piece = item.text or ""
            elif item.tag == qn("a:br"):
                piece = "\n"
            elif field == "slidenum":
                piece = NUMBER
            elif field.startswith("datetime"):
                piece = DATE
            else:
                shown = equation(item, self.inline)
                piece = self.inline(item) if shown is None else shown
            if not piece:
                continue
            link = item.find(f"{qn('a:rPr')}/{qn('a:hlinkClick')}")
            rel = self.rels.get(link.get(qn("r:id"))) if link is not None else None
            url = rel.target_ref if rel is not None and rel.is_external else None
            if url and url == last:
                text = text[: -len(f"]({url})")] + f"{piece}]({url})"
            else:
                text += f"[{piece}]({url})" if url else piece
            last = url
        return text


if __name__ == "__main__":
    common.main(reference)
