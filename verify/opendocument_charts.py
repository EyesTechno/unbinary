"""The charts of the sheets of OpenDocument, from their XML."""

import posixpath
import re
import zipfile

import common
from lxml import etree

SPACE = "urn:oasis:names:tc:opendocument:xmlns:"
NS = {name: f"{SPACE}{name}:1.0" for name in ("chart", "table", "text", "style", "office")} | {
    "svg": f"{SPACE}svg-compatible:1.0",
    "draw": f"{SPACE}drawing:1.0",
    "loext": "urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0",
}
KINDS = {"circle": "pie", "ring": "doughnut", "filled-radar": "radar"}
OWN = re.compile(r"\$?'?local-table'?\.\$?([A-Z]+)\$?(\d+)(?::.*\.\$?([A-Z]+)\$?(\d+))?")


def get(node, name, default=None):
    space, key = name.split(":")
    return default if node is None else node.get(f"{{{NS[space]}}}{key}", default)


def chart_lines(path, folders, sheet):
    with zipfile.ZipFile(path) as file:
        for folder in dict.fromkeys(folders):
            part = posixpath.normpath(posixpath.join(folder, "content.xml"))
            root = etree.fromstring(file.read(part)) if part in file.namelist() else None
            chart = root.find("office:body/office:chart/chart:chart", NS) if root is not None else None
            if chart is not None:
                yield from one_chart(root, chart, sheet)


def one_chart(root, chart, sheet):
    styles = {get(item, "style:name"): item.find("style:chart-properties", NS) for item in root.iterfind("office:automatic-styles/style:style", NS)}
    plot = chart.find("chart:plot-area", NS)
    title = "<br>".join(filter(None, (text_of(chart.find(f"chart:{name}", NS)) for name in ("title", "subtitle"))))
    yield f"[chart] {title}" if title else "[chart]"
    properties = styles.get(get(plot, "chart:style-name"))
    series = plot.findall("chart:series", NS) if plot is not None else []
    for item in series:
        yield series_line(chart, item, series[0], properties, sheet)
        yield from (f"[label] {text}" for label in item.iterfind(".//chart:data-label", NS) if (text := text_of(label)))
    if get(chart, "chart:class") in ("chart:circle", "chart:ring"):
        return
    for axis in plot.iterfind("chart:axis", NS) if plot is not None else []:
        yield from axis_line(axis, styles.get(get(axis, "chart:style-name")))


def text_of(node):
    lines = ("".join(item.itertext()).strip() for item in node.iterfind("text:p", NS)) if node is not None else []
    return "<br>".join(filter(None, lines))


def is_set(properties, name):
    return get(properties, f"chart:{name}") == "true"


def axis_line(axis, properties):
    second = get(axis, "chart:name", "").startswith("secondary")
    low, high = (value and common.sheet_number(common.number_from(value)) for value in (get(properties, "chart:minimum"), get(properties, "chart:maximum")))
    details = [
        text_of(axis.find("chart:title", NS)),
        f"from {low} to {high}" if low and high else f"from {low}" if low else f"up to {high}" if high else "",
        "logarithmic" if is_set(properties, "logarithmic") else "",
        "reversed" if is_set(properties, "reverse-direction") else "",
        "not shown" if get(properties, "chart:visible") == "false" and not second else "",
    ]
    if any(details):
        yield f"[{'second ' if second else ''}{get(axis, 'chart:dimension')} axis] {', '.join(filter(None, details))}"


def series_line(chart, series, first, plot, sheet):
    own = get(series, "chart:class", get(chart, "chart:class", "")).removeprefix("chart:")
    details = [
        KINDS.get(own, own) + ("3D" if is_set(plot, "three-dimensional") else ""),
        "horizontal" if is_set(plot, "vertical") else "",
        "100% stacked" if is_set(plot, "percentage") else "stacked" if is_set(plot, "stacked") else "",
        "filled" if own == "filled-radar" else "",
        "second y axis" if get(series, "chart:attached-axis") == "secondary-y" else "",
    ]
    values, names, sizes = ranges_of(chart, series, first, own)
    end = f"{name_of(chart, series, sheet) or '(no name)'} ({', '.join(filter(None, details))})"
    if not OWN.fullmatch(values):
        shown = [show_range(item, sheet) if item else item for item in (values, names, sizes)]
        by, size = (f" by {shown[1]}" if names else ""), (f", sizes {shown[2]}" if sizes else "")
        return f"[series {shown[0]}{by}{size}] {end}"
    texts = own_values(chart, names) if names else []
    points = [f"{texts[index]} = {value}" if index < len(texts) else value for index, value in enumerate(own_values(chart, values))]
    return f"[series] {end}: {' | '.join(points)}"


def ranges_of(chart, series, first, kind):
    domains, shared = ([get(item, "table:cell-range-address") for item in node.iterfind("chart:domain", NS)] for node in (series, first))
    domains += shared[len(domains):]
    values = get(series, "chart:values-cell-range-address", "")
    if kind == "bubble":
        return domains[0], domains[1] if len(domains) > 1 else None, values
    names = [get(item, "table:cell-range-address") for item in chart.iterfind("chart:plot-area/chart:axis/chart:categories", NS)]
    return values, next(iter([*domains, *names]), None), None


def name_of(chart, series, sheet):
    place = get(series, "chart:label-cell-address")
    if place is None:
        return re.sub('^"(.*)"$', r"\1", get(series, "loext:label-string", "")).replace('""', '"')
    for cell in chart.iterfind("table:table//table:table-cell", NS):
        if cell.findtext("draw:g/svg:desc", None, NS) == place:
            return text_of(cell)
    return next(iter(own_values(chart, place)), None) or show_range(place, sheet)


def own_values(chart, place):
    found = OWN.fullmatch(place)
    if not found:
        return []
    column = lambda name: sum((ord(letter) - 64) * 26**index for index, letter in enumerate(reversed(name)))
    left, right = column(found[1]), column(found[3] or found[1])
    rows = chart.findall("table:table//table:table-row", NS)[int(found[2]) - 1 : int(found[4] or found[2])]
    cells = [cell for row in rows for cell in row.findall("table:table-cell", NS)[left - 1 : right]]
    return [text_of(cell) if get(cell, "office:value") is None else common.sheet_number(common.number_from(get(cell, "office:value"))) for cell in cells]


def show_range(text, sheet):
    shown = []
    for range_ in re.findall(r"(?:'(?:[^']|'')*'|[^\s'])+", text):
        ends = [re.fullmatch(r"\$?('(?:[^']|'')*'|[^'.]*)\.(.*)", end) for end in re.split(r":(?=(?:[^']*'[^']*')*[^']*$)", range_)]
        name = ends[0][1]
        is_own = name.strip("'").replace("''", "'") == sheet or not name
        shown.append(("" if is_own else f"{name}.") + ":".join(end[2].replace("$", "") for end in ends))
    return " ".join(shown)
