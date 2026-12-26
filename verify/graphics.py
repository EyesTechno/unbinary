"""The text of charts and SmartArt, from their XML."""

import common
from lxml import etree

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
C = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"
D = "{http://schemas.openxmlformats.org/drawingml/2006/diagram}"


def graphic_lines(rels):
    """The lines for the relationships of a drawing, in order and without repeating any."""
    for rel in dict.fromkeys(rel for rel in rels if not rel.is_external):
        kind = rel.reltype.split("/")[-1]
        if kind in ("chart", "chartEx", "diagramData"):
            root = etree.fromstring(rel.target_part.blob)
            for line in diagram(root) if kind == "diagramData" else chart(root):
                yield f"  {line}"


def paragraph(item):
    return "".join("<br>" if part.tag == f"{A}br" else part.text or "" for part in item.iter(f"{A}t", f"{A}br")).strip()


def chart(root):
    series = f"ancestor::*[local-name() = 'ser']"
    for item in root.iter(f"{A}p", f"{C}ser", f"{C}strRef"):
        if item.tag == f"{A}p":
            if paragraph(item) and (not item.xpath(series) or item.xpath("ancestor::*[local-name() = 'dLbls']")):
                yield paragraph(item)
        elif item.tag == f"{C}ser":
            kind = item.getparent().tag.removeprefix(C).removesuffix("Chart")
            name = " ".join(values(item.find(f"{C}tx")).values()) or "(no name)"
            yield f"{name} ({kind}): " + " | ".join(points(item))
        elif not item.xpath(series) or item.xpath("ancestor::*[local-name() = 'dLbls']"):
            yield from values(item).values()


def points(series):
    names, numbers = (values(series.find(f"{C}{a}") if series.find(f"{C}{a}") is not None else series.find(f"{C}{b}")) for a, b in (("cat", "xVal"), ("val", "yVal")))
    sizes = values(series.find(f"{C}bubbleSize"))
    for index, number in numbers.items():
        yield (f"{names[index]} = " if index in names else "") + number + (f" (size {sizes[index]})" if index in sizes else "")


def values(element):
    if element is None:
        return {}
    levels = element.findall(f".//{C}lvl")
    if levels:
        found = {}
        inner, *outer = [{int(point.get("idx")): point.findtext(f"{C}v", "").strip() for point in level.iter(f"{C}pt")} for level in levels]
        for index, name in inner.items():
            groups = [group[max(start for start in group if start <= index)] for group in reversed(outer) if min(group, default=index + 1) <= index]
            found[index] = " / ".join(text for text in [*groups, name] if text)
        return found
    if element.find(f"{C}v") is not None:
        return {0: (element.findtext(f"{C}v") or "").strip()}
    return {int(point.get("idx")): value(point) for point in element.iter(f"{C}pt")}


def value(point):
    text = point.findtext(f"{C}v", "").strip()
    if point.getparent().tag.startswith(f"{C}num"):
        try:
            return common.sheet_number(common.number_from(text))
        except (ValueError, ArithmeticError):
            pass
    return text


def diagram(root):
    kinds = {point.get("modelId"): point for point in root.iterfind(f"{D}ptLst/{D}pt") if point.get("type", "node") in ("node", "doc", "asst")}
    links = [link for link in root.iterfind(f"{D}cxnLst/{D}cxn") if link.get("type", "parOf") == "parOf"]
    links = [link for link in links if link.get("srcId") in kinds and link.get("destId") in kinds]
    seen = []

    def show(key, level):
        if key in seen:
            return
        seen.append(key)
        text = "<br>".join(paragraph(item) for item in kinds[key].iterfind(f"{D}t/{A}p"))
        if text:
            yield "  " * level + f"- {text}"
        for link in sorted((link for link in links if link.get("srcId") == key), key=lambda link: int(link.get("srcOrd"))):
            yield from show(link.get("destId"), level + bool(text))

    below = {link.get("destId") for link in links}
    for key in kinds:
        if key not in below:
            yield from show(key, 0)
