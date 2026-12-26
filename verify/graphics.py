"""The text of charts and SmartArt, from their XML."""

import re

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


def chart(root, sheet=None):
    """The title, the series and the axes. In a sheet, whose name is `sheet`, the series have their ranges."""
    title, plot = root.find(f"{C}chart/{C}title"), root.find(f"{C}chart/{C}plotArea")
    texts = list(chart_texts(root if root.find(f"{C}chart") is None else title))
    label = "" if sheet is None else "[label] "
    yield from texts if sheet is None else ["[chart] " + "<br>".join(texts) if texts else "[chart]"]
    axes = axes_of(plot)
    for item in plot if plot is not None else []:
        if item in axes:
            yield from axis_line(item, axes[item])
            yield from (label + text for text in chart_texts(item.find(f"{C}dispUnits")))
        elif isinstance(item.tag, str) and item.tag.endswith("Chart"):
            for part in item:
                if part.tag == f"{C}ser":
                    yield series_line(part, kind_of(item, axes), sheet)
                    yield from (label + text for text in chart_texts(part.find(f"{C}dLbls")))
                elif part.tag == f"{C}dLbls":
                    yield from (label + text for text in chart_texts(part))


def chart_texts(root):
    for item in root.iter(f"{A}p", f"{C}strRef") if root is not None else []:
        yield from [paragraph(item)] if item.tag == f"{A}p" and paragraph(item) else []
        yield from values(item).values() if item.tag == f"{C}strRef" else []


def setting(item, path):
    found = item.find("/".join(C + name for name in path.split("/")))
    return None if found is None else found.get("val", "")


def axes_of(plot):
    """The letter of each axis, and how many there were before with the same."""
    kinds = {f"{C}catAx": "x", f"{C}dateAx": "x", f"{C}serAx": "z", f"{C}valAx": "y"}
    items = [item for item in plot if item.tag in kinds] if plot is not None else []
    across = {setting(group, "axId") for name in ("scatter", "bubble") for group in plot.iterfind(f"{C}{name}Chart")} if items else set()
    letters = ["x" if setting(item, "axId") in across - {None} else kinds[item.tag] for item in items]
    return {item: (letter, letters[:index].count(letter)) for index, (item, letter) in enumerate(zip(items, letters))}


def axis_line(item, place):
    letter, before = place
    low, high = (value and common.sheet_number(common.number_from(value)) for value in (setting(item, "scaling/min"), setting(item, "scaling/max")))
    limits = [f"from {low} to {high}"] if low and high else [f"from {low}"] if low else [f"up to {high}"] if high else []
    details = ["<br>".join(chart_texts(item.find(f"{C}title"))), *limits]
    details += ["logarithmic"] if setting(item, "scaling/logBase") is not None else []
    details += ["reversed"] if setting(item, "scaling/orientation") == "maxMin" else []
    details += ["not shown"] if not before and setting(item, "delete") not in (None, "0", "false") else []
    if any(details):
        yield f"[{'second ' if before else ''}{letter} axis] {', '.join(filter(None, details))}"


def kind_of(group, axes):
    own = {item.get("val") for item in group.iterfind(f"{C}axId")}
    grouping = {"stacked": ["stacked"], "percentStacked": ["100% stacked"]}.get(setting(group, "grouping"), [])
    is_second = any(place[0] == "y" and place[1] and setting(axis, "axId") in own for axis, place in axes.items())
    details = [
        *(["horizontal"] if setting(group, "barDir") == "bar" else []),
        *grouping,
        *(["filled"] if setting(group, "radarStyle") == "filled" else []),
        *(["second y axis"] if is_second else []),
    ]
    return ", ".join([group.tag.removeprefix(C).removesuffix("Chart"), *details])


def series_line(series, kind, sheet):
    get = lambda *names: next((show_range(series.findtext(f"{C}{name}//{C}f"), sheet) for name in names if series.find(f"{C}{name}//{C}f") is not None), None)
    title = " ".join(values(series.find(f"{C}tx")).values()) or (sheet is not None and get("tx")) or "(no name)"
    title = f"{title} ({kind})"
    main, names, sizes = get("val", "yVal"), get("cat", "xVal"), get("bubbleSize")
    if sheet is None or not main:
        return ("" if sheet is None else "[series] ") + f"{title}: " + " | ".join(points(series))
    return f"[series {main}" + (f" by {names}" if names else "") + (f", sizes {sizes}" if sizes else "") + f"] {title}"


def show_range(text, sheet):
    """Without the signs for cells that do not move, and without the name of this sheet."""
    parts = re.split(r"('(?:[^']|'')*'!)", text.strip())
    own = "'" + (sheet or "").replace("'", "''") + "'!"
    plain = re.compile(rf"(?<![^(),:\s]){re.escape(sheet or '')}!")
    return "".join(part if index % 2 and part != own else "" if index % 2 else plain.sub("", part.replace("$", "")) for index, part in enumerate(parts))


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
