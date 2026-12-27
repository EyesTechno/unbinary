"""Compares with odfpy: `pip install odfpy`."""

import re

import common
from excel import show_text
from odf.element import Element
from odf.namespaces import DRAWNS, OFFICENS, STYLENS, TABLENS, XLINKNS
from opendocument import Text, attribute, elements, find, items, load, name, times
from opendocument_charts import chart_lines
from openpyxl.utils import get_column_letter
from properties import zip_parts

CALCNS = "urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"


def reference(path):
    document = load(path)
    hidden = {
        attribute(style, STYLENS, "name")
        for style in document.automaticstyles.childNodes
        if name(style) == "style:style"
        for item in style.childNodes
        if name(item) == "style:table-properties" and str(attribute(item, TABLENS, "display")) == "false"
    }
    body = find(document.body, "office:spreadsheet")
    names = []
    first = True
    for item in body.childNodes:
        if name(item) == "table:table":
            if not first:
                yield ""
            first = False
            title = attribute(item, TABLENS, "name", "")
            yield f"== Sheet: {title}" + (" (hidden)" if attribute(item, TABLENS, "style-name") in hidden else "")
            if find(item, "table:table-source"):
                yield "(a copy of a sheet of another file)"
            yield from sheet_lines(item)
            objects = item.getElementsByType(lambda **_: Element(qname=(DRAWNS, "object"), check_grammar=False))
            yield from chart_lines(path, [attribute(node, XLINKNS, "href", "") for node in objects], title)
            names += name_lines(find(item, "table:named-expressions"), f" ({title})")
        elif name(item) == "table:named-expressions":
            names += name_lines(item, "")
    if names:
        yield from ["", "== Names", *names]
    yield from zip_parts(path)


def name_lines(node, sheet):
    for item in node.childNodes if node else []:
        if name(item):
            range_ = attribute(item, TABLENS, "cell-range-address")
            value = plain(range_) if range_ is not None else formula(attribute(item, TABLENS, "expression", ""))
            yield f"{attribute(item, TABLENS, 'name')}{sheet}: {value}"


def sheet_lines(sheet):
    empty, number, comments, merged = 0, 1, [], []
    shapes = [text for item in items(sheet, "table:shapes") for text in shape_texts(item)]
    hidden = hidden_ranges(items(sheet, "table:table-column"), "columns", get_column_letter)
    hidden += hidden_ranges(items(sheet, "table:table-row"), "rows", str)
    for row in items(sheet, "table:table-row"):
        cells, column = [], 1
        for cell in items(row, "table:table-cell", "table:covered-table-cell"):
            shown, (count, note) = show_cell(cell), times(cell, "columns")
            for index in range(count if shown else 0):
                cells.append(f"{get_column_letter(column + index)}: {shown}{note}")
            comment = find(cell, "office:annotation")
            if comment:
                author = find(comment, "dc:creator")
                author = "".join(node.data for node in author.childNodes) if author else ""
                text = "\n".join(Text().blocks(comment)).lstrip()
                comments.append(f"[comment {get_column_letter(column)}{number}] {author}: {common.without_author(text, author)}")
            shapes += shape_texts(cell)
            wide, high = (int(attribute(cell, TABLENS, f"number-{what}-spanned", 1)) for what in ("columns", "rows"))
            if wide > 1 or high > 1:
                end = f"{get_column_letter(column + wide - 1)}{number + high - 1}"
                merged.append(f"{get_column_letter(column)}{number}:{end}")
            column += int(attribute(cell, TABLENS, "number-columns-repeated", 1))
        total = int(attribute(row, TABLENS, "number-rows-repeated", 1))
        number += total
        if not cells:
            empty += total
            continue
        if empty:
            yield f"({empty} empty {'row' if empty == 1 else 'rows'})"
        empty = 0
        count, note = times(row, "rows")
        yield from [" | ".join(cells) + note] * count
    if merged:
        yield f"[merged] {' '.join(merged)}"
    if hidden:
        more = f" and {len(hidden) - 50} more" if len(hidden) > 50 else ""
        yield f"[hidden] {' '.join(hidden[:50])}{more}"
    yield from comments
    yield from (f"[shape] {text}" for text in shapes)


def shape_texts(node):
    found = []
    for item in elements(node):
        if name(item).startswith("draw:"):
            lines = [line for part in elements(item) if name(part).startswith("text:") for line in Text().block(part)]
            found += ["<br>".join(lines)] if any(line.strip() for line in lines) else []
            found += shape_texts(item)
    return found


def hidden_ranges(found, what, show):
    ranges, start = [], 1
    for item in found:
        end = start + int(attribute(item, TABLENS, f"number-{what}-repeated", 1))
        if attribute(item, TABLENS, "visibility") in ("collapse", "filter"):
            if ranges and ranges[-1][1] == start:
                ranges[-1][1] = end
            else:
                ranges.append([start, end])
        start = end
    return [f"{show(first)}:{show(last - 1)}" for first, last in ranges]


def show_cell(cell):
    value = show_value(cell)
    text = attribute(cell, TABLENS, "formula")
    if text is None:
        return value
    text = formula(text)
    if attribute(cell, TABLENS, "number-matrix-rows-spanned"):
        text = "{" + text + "}"
    return f"{text} -> {value}" if value else text


def show_value(cell):
    get = lambda key: attribute(cell, OFFICENS, key)
    parts = [item for item in elements(cell) if not name(item).startswith("draw:") and name(item) != "office:annotation"]
    text = "\n".join(line for item in parts for line in Text().block(item))
    kind = get("value-type")
    if attribute(cell, CALCNS, "value-type") == "error":
        return text
    if kind in ("float", "percentage", "currency") and get("value") is not None:
        value = get("value")
        if attribute(cell, TABLENS, "formula") and re.search(r"\.\d{6,}", value):
            # unbinary leaves out the last digits of a result.
            value = f"{float(value):.13g}"
        return common.sheet_number(common.number_from(value))
    if kind == "date" and get("date-value"):
        date, _, time = get("date-value").partition("T")
        return f"{date} {trim(time)}" if time else date
    if kind == "time" and get("time-value"):
        found = re.fullmatch(r"(-?)P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.,]+)S)?", get("time-value"))
        hours = int(found[2] or 0) * 24 + int(found[3] or 0)
        return trim(f"{found[1]}{hours:02}:{int(found[4] or 0):02}:{(found[5] or '0').replace(',', '.')}")
    if kind == "boolean":
        return (get("boolean-value") or text).upper()
    return show_text(text if get("string-value") is None else get("string-value"))


def trim(time):
    start, seconds = time.rsplit(":", 1)
    whole, _, fraction = seconds.replace(",", ".").partition(".")
    fraction = fraction.rstrip("0")
    return f"{start}:{int(whole):02}" + (f".{fraction}" if fraction else "")


def formula(text):
    """Takes the brackets of the references away, reading one character after another."""
    text = re.sub("^(of|oooc):", "", text)
    result, inside, start = "", False, 0
    while start < len(text):
        character = text[start]
        if character == '"' and not inside or character == "'" and inside:
            end = text.find(character, start + 1)
            end = len(text) if end < 0 else end + 1
            result += text[start:end]
            start = end
            continue
        if character == "[" and not inside:
            inside, begin = True, len(result)
        elif character == "]" and inside:
            inside = False
            result = result[:begin] + plain(result[begin:])
        else:
            result += character
        start += 1
    return result


def plain(text):
    pieces = re.split("('[^']*')", text)
    pieces[::2] = [re.sub(r"(?<=[: ])\.", "", piece) for piece in pieces[::2]]
    return "".join(pieces).removeprefix(".")


# An element without children is false otherwise.
Element.__bool__ = lambda self: True


if __name__ == "__main__":
    common.main(reference, program=common.IN_PLACE)
