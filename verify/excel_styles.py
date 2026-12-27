"""The formats of the cells of a sheet, with the functions of openpyxl."""

from openpyxl.cell import Cell
from openpyxl.styles import Font
from openpyxl.styles.colors import COLOR_INDEX
from openpyxl.utils import get_column_letter

# The colors of the workbook that is open, by their number.
palette = []


def use_palette(book):
    # openpyxl has none if the workbook only has the last colors that somebody chose. The last two are of the system.
    palette[:] = (book._colors or COLOR_INDEX)[:64]


def format_lines(book, sheet):
    normal = book._fonts[book._cell_styles[0].fontId]
    first = text(Cell(sheet, 1, 1, style_array=book._cell_styles[0]), normal)
    describe = lambda item: "" if (shown := text(item, normal)) == first else shown
    groups = {}
    for item in sheet.column_dimensions.values():
        if shown := describe(item):
            groups.setdefault(shown, []).append(("column", item.min, item.max))
    above, row_number = {}, 0
    cells = {}
    for (row, column), cell in sheet._cells.items():
        cells.setdefault(row, []).append((column, cell))
    rows = {number for number, row in sheet.row_dimensions.items() if row.customFormat}
    for row in sorted(cells.keys() | rows):
        if row in rows and (shown := describe(sheet.row_dimensions[row])):
            groups.setdefault(shown, []).append(("row", row, row))
        runs = []
        for column, cell in sorted(cells.get(row, []), key=lambda pair: pair[0]):
            shown = describe(cell)
            if runs and runs[-1][0] == shown and runs[-1][2] == column - 1:
                runs[-1][2] = column
            else:
                runs.append([shown, column, column])
        above = above if row == row_number + 1 else {}
        current = {}
        for run in (tuple(run) for run in runs if run[0]):
            if run in above:
                current[run] = above[run]
                current[run][1] = row
            else:
                current[run] = [row, row]
                groups.setdefault(run[0], []).append((run, current[run]))
        above, row_number = current, row
    same = columns_with_one_format(sheet, describe)
    for shown in sorted(groups, key=lambda text: text.encode("utf-16-be")):
        ranges = groups[shown]
        cells = {column for item in ranges if len(item) == 2 for column in range(item[0][1], item[0][2] + 1)}
        if cells <= same:
            ranges = [item for item in ranges if len(item) == 3]
        names = whole(ranges, "column") + whole(ranges, "row") + [name(*item) for item in ranges if len(item) == 2]
        more = f" and {len(names) - 50} more" if len(names) > 50 else ""
        yield f"[format {' '.join(names[:50])}{more}] {shown}"


def columns_with_one_format(sheet, describe):
    """The columns where all the cells have the format of the column, so their cells are not listed."""
    formats = {}
    for item in sheet.column_dimensions.values():
        if shown := describe(item):
            formats.update(dict.fromkeys(range(item.min, item.max + 1), shown))
    different = {column for (_, column), cell in sheet._cells.items() if describe(cell) != formats.get(column, "")}
    return formats.keys() - different


def normal_format(book):
    if not book._cell_styles:
        return ""
    return text(Cell(book._sheets[0], 1, 1, style_array=book._cell_styles[0]), Font())


def whole(ranges, kind):
    numbers = {number for item in ranges if item[0] == kind for number in range(item[1], item[2] + 1)}
    starts = sorted(number for number in numbers if number - 1 not in numbers)
    ends = sorted(number for number in numbers if number + 1 not in numbers)
    show = get_column_letter if kind == "column" else str
    return [f"{show(start)}:{show(end)}" for start, end in zip(starts, ends)]


def other_lines(sheet):
    merged = [str(item) for item in sorted(getattr(sheet, "merged", None) or [], key=lambda item: (item.min_row, item.min_col))]
    if merged:
        yield f"[merged] {' '.join(merged)}"
    hidden = [("column", item.min, item.max) for item in sheet.column_dimensions.values() if item.hidden]
    hidden += [("row", number, number) for number, row in sheet.row_dimensions.items() if row.hidden]
    if hidden:
        yield f"[hidden] {' '.join(whole(hidden, 'column') + whole(hidden, 'row'))}"


def name(run, rows):
    first, last = f"{get_column_letter(run[1])}{rows[0]}", f"{get_column_letter(run[2])}{rows[1]}"
    return first if first == last else f"{first}:{last}"


def code(text):
    """With \\- and not "-", which is the same."""
    shown, at = "", 0
    while at < len(text):
        end = text.find('"', at + 1)
        if text[at] in "\\_*":
            piece = text[at : at + 2]
        else:
            piece = text[at : end + 1] if text[at] == '"' and end > 0 else text[at]
        at += len(piece)
        shown += "\\" + piece[1] if len(piece) == 3 and piece[0] == '"' else piece
    return shown


def color(value):
    if value is None:
        return "auto"
    tint = f" tint {round(value.tint, 3):g}" if value.tint else ""
    if value.type == "rgb":
        return value.rgb[2:] + tint
    if value.type == "theme":
        return f"theme {value.theme}{tint}"
    return f"{palette[value.indexed][2:]}{tint}" if value.type == "indexed" and value.indexed < len(palette) else "auto"


def text(item, normal):
    font, fill, border, align = item.font, item.fill, item.border, item.alignment
    found = []
    if item.number_format.lower() != "general":
        found.append(f"number format {code(item.number_format)}")
    if font.name is not None and font.name != normal.name:
        found.append(f"font {font.name}")
    if font.sz is not None and font.sz != normal.sz:
        found.append(f"{font.sz:g} pt")
    for key, label in (("b", "bold"), ("i", "italic"), ("strike", "strikethrough")):
        if bool(getattr(font, key)) != bool(getattr(normal, key)):
            found.append(label if getattr(font, key) else f"not {label}")
    if font.u != normal.u:
        found.append(f"underline {font.u}" if font.u else "not underlined")
    if color(font.color) != color(normal.color):
        found.append(f"color {color(font.color)}")
    if font.vertAlign != normal.vertAlign:
        found.append(font.vertAlign or "baseline")
    if fill.tagname == "gradientFill":
        found.append("fill from " + " to ".join(color(stop.color) for stop in fill.stop))
    elif fill.fill_type:
        kind, front = fill.fill_type, color(fill.fgColor)
        found.append(f"fill {front}" if kind == "solid" else f"fill {kind} {front} on {color(fill.bgColor)}")
    lines = {}
    for side in ("left", "right", "top", "bottom", "diagonal"):
        line = getattr(border, side)
        if line is not None and line.style and line.style != "none":
            lines.setdefault(f"{line.style} {color(line.color)}", []).append(side)
    found += [f"border {'+'.join(sides)} {line}" for line, sides in lines.items()]
    if align.horizontal not in (None, "general"):
        found.append(f"align {align.horizontal}")
    if align.vertical not in (None, "bottom"):
        found.append(f"align {align.vertical} (vertical)")
    if align.wrap_text:
        found.append("wrap text")
    if align.textRotation:
        found.append(f"rotation {align.textRotation}")
    if align.indent:
        found.append(f"indent {align.indent:g}")
    if align.shrink_to_fit:
        found.append("shrink to fit")
    if not item.protection.locked:
        found.append("not locked")
    if item.protection.hidden:
        found.append("formula hidden")
    return ", ".join(found)
