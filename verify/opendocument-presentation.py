"""Compares with odfpy: `pip install odfpy`."""

import common
from odf import namespaces as ns
from opendocument import Text, attribute, find, load, name
from opendocument_formats import Formats
from properties import zip_parts

FIELDS = {"text:page-number": "[slide number]", "text:date": "[date]", "text:time": "[time]"}


class Slide(Text):
    def pieces(self, nodes, boxes):
        for node in nodes:
            if name(node) in FIELDS and str(attribute(node, ns.TEXTNS, "fixed")) != "true":
                yield FIELDS[name(node)]
            else:
                yield from super().pieces([node], boxes)


def words(node):
    return "".join(item.data for item in node.childNodes if item.nodeType == item.TEXT_NODE)


def shapes(node):
    for item in node.childNodes:
        if name(item) == "draw:g":
            yield from shapes(item)
        elif name(item).startswith("draw:") and str(attribute(item, ns.PRESENTATIONNS, "placeholder")) != "true":
            lines = Slide().block(item)
            if any(line.strip() and line not in FIELDS.values() for line in lines):
                yield item, lines


def label(start, lines):
    return [start + lines[0].lstrip(), *lines[1:]] if lines else [start.rstrip()]


def reference(path):
    document = load(path)
    body = find(document.body, "office:presentation") or find(document.body, "office:drawing")
    styles = [item for item in document.automaticstyles.childNodes if name(item) == "style:style"]
    styles = {attribute(item, ns.STYLENS, "name"): find(item, "style:drawing-page-properties") for item in styles}
    footers = {attribute(item, ns.PRESENTATIONNS, "name"): words(item) for item in body.childNodes if name(item) == "presentation:footer-decl"}
    pages = [item for item in body.childNodes if name(item) == "draw:page"]
    formats = Formats(path, FIELDS)
    same_pages = [item for item in formats.body.childNodes if name(item) == "draw:page"]
    for index, page in enumerate(pages):
        if index:
            yield ""
        found = list(shapes(page))
        title, end = "", ""
        if name(body) == "office:drawing":
            kind, own = "Page", attribute(page, ns.DRAWNS, "name", "")
            title = "" if own.startswith("page") and own[4:].isdigit() else own
        else:
            kind = "Slide"
            style = styles.get(attribute(page, ns.DRAWNS, "style-name"))
            setting = lambda key: str(attribute(style, ns.PRESENTATIONNS, key)) if style is not None else ""
            end = " (hidden)" if setting("visibility") == "hidden" else ""
            titles = [item for item in found if attribute(item[0], ns.PRESENTATIONNS, "class") == "title"]
            if titles:
                title = "<br>".join(titles[0][1])
                found = [item for item in found if item[0] is not titles[0][0]]
        yield f"== {kind}" + (f": {title}" if title else "") + end
        formats.slide(same_pages[index], f"Formats of the {kind.lower()}" + (f": {title}" if title else ""))
        for _, lines in found:
            yield from lines
        if kind == "Slide":
            footer = footers.get(attribute(page, ns.PRESENTATIONNS, "use-footer-name"))
            if footer and setting("display-footer") == "true":
                yield f"[footer] {footer}"
            notes = find(page, "presentation:notes")
            lines = [line for _, own in shapes(notes) for line in own] if notes is not None else []
            if lines:
                yield from label("[notes] ", lines)
        for item in page.childNodes:
            if name(item) in ("office:annotation", "officeooo:annotation"):
                author = find(item, "dc:creator")
                yield from label(f"[comment] {words(author) if author is not None else ''}: ", Text().blocks(item))
    yield from formats.slides("pages" if name(body) == "office:drawing" else "slides")
    yield from zip_parts(path)


if __name__ == "__main__":
    common.main(reference)
