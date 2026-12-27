"""Compares with xlrd, olefile and Apache POI. xlrd does not show formulas or properties, so those come from POI."""

import datetime
import os
import re
import struct

import common
import olefile
import xlrd
from excel import show_text, show_time
from ole import parts, poi, properties
from xlrd.xldate import xldate_as_datetime

KINDS = {1: "macros", 2: "chart", 6: "code"}
STATES = {1: "hidden", 2: "veryHidden"}


def tidy(text):
    """POI leaves a space for values that are missing, and writes whole rows and the folders of other files in its own way."""
    text = re.sub(r"(?<=[(,]) (?=[,)])", "", text)
    text = re.sub(r"\$A(\$?\d+):\$IV(\$?\d+)", r"\1:\2", text)
    if match := re.search(r"'\[([^\]]*[/\\])([^\]/\\]+)\]", text):
        folder = match[1] if "://" in match[1] else match[1].replace("/", "\\")
        folder = re.sub(r"^(\w:)(?!\\)", r"\1\\", re.sub("^.(?=https?:)", "", folder))
        text = text.replace(match[0], f"'{folder}[{match[2]}]")
    return text


def workbook(path):
    with olefile.OleFileIO(path) as file:
        return file.openstream("Workbook" if file.exists("Workbook") else "Book").read()


def sheet_list(data):
    """All of them, because xlrd leaves out the ones of charts and macros."""
    at, found = 0, []
    while at + 4 <= len(data):
        kind, size = struct.unpack_from("<HH", data, at)
        if kind == 0x0A:
            return found
        if kind == 0x85:
            found.append((data[at + 8] & 3, data[at + 9], struct.unpack_from("<I", data, at + 4)[0]))
        at += 4 + size


def shape_lines(data, at):
    """The texts over the cells that are not in a comment. xlrd does not keep them, and POI only finds some."""
    depth, number, comments, texts = 0, None, set(), []
    while at + 4 <= len(data):
        kind, size = struct.unpack_from("<HH", data, at)
        body, at = data[at + 4 : at + 4 + size], at + 4 + size
        depth += {0x809: 1, 0x0A: -1}.get(kind, 0)
        if depth == 0:
            break
        if depth > 1:
            continue
        if kind == 0x5D and size >= 8:
            is_comment, number = struct.unpack_from("<HH", body, 4)
            comments |= {number} if is_comment == 0x19 else set()
        elif kind == 0x1C and size >= 8:
            comments.add(struct.unpack_from("<H", body, 6)[0])
        elif kind == 0x1B6:
            left, text = struct.unpack_from("<H", body, 10)[0], ""
            while left > 0 and data[at : at + 2] == b"\x3c\0":
                size = struct.unpack_from("<H", data, at + 2)[0]
                part = data[at + 5 : at + 4 + size].decode("utf-16-le" if data[at + 4] & 1 else "latin-1")
                text, left, at = text + part, left - len(part), at + 4 + size
            texts.append((number, text.strip()))
    for number, text in texts:
        if text and number not in comments:
            yield "[shape] " + "<br>".join(line.strip() for line in text.split("\n"))


def reference(path):
    lines = poi(path)
    found = {(kind, place): tidy(text) for kind, place, text in lines}
    book = xlrd.open_workbook(path, formatting_info=True, logfile=open(os.devnull, "w"))
    sheets = {sheet.name: sheet for sheet in book.sheets()}
    data = workbook(path)
    for index, (state, kind, start) in enumerate(sheet_list(data)):
        name = found["sheet", str(index)]
        if index:
            yield ""
        notes = [note for note in (KINDS.get(kind), STATES.get(state)) if note]
        yield f"== Sheet: {name}" + (f" ({', '.join(notes)})" if notes else "")
        if kind == 0:
            yield from sheet_lines(book, sheets[name], {place: text for (kind, place), text in found.items() if kind == str(index)})
            yield from shape_lines(data, start)
    names = []
    for number, item in enumerate(book.name_obj_list):
        where = f" ({book.sheet_by_index(item.scope).name})" if item.scope >= 0 else ""
        if not item.name.startswith("_xlfn."):
            names.append(f"{name_of(item)}{where}: {found.get(('name', str(number)), '')}")
    yield from ["", "== Names", *names] if names else []
    yield from properties(lines)
    yield from parts(path)


def name_of(item):
    return f"_xlnm.{item.name}" if item.builtin else item.name


def sheet_lines(book, sheet, formulas):
    last = -1
    for number in range(sheet.nrows):
        cells = []
        for column in range(sheet.row_len(number)):
            text = show_cell(book, sheet.cell(number, column))
            name = f"{xlrd.colname(column)}{number + 1}"
            if name in formulas:
                text = formulas[name] + (f" -> {text}" if text else "")
            if text:
                cells.append(f"{xlrd.colname(column)}: {text}")
        if cells:
            if number - last > 1:
                yield f"({number - last - 1} empty {'row' if number - last == 2 else 'rows'})"
            yield " | ".join(cells)
            last = number
    if sheet.merged_cells:
        ranges = sorted((top, left, bottom, right) for top, bottom, left, right in sheet.merged_cells)
        yield "[merged] " + " ".join(cells_of(top, bottom - 1, left, right - 1) for top, left, bottom, right in ranges)
    columns = joined([column + 1 for column, info in sheet.colinfo_map.items() if info.hidden and column < 256])
    rows = joined([row + 1 for row, info in sheet.rowinfo_map.items() if info.hidden])
    hidden = [f"{xlrd.colname(first - 1)}:{xlrd.colname(end - 1)}" for first, end in columns] + [f"{first}:{end}" for first, end in rows]
    if hidden:
        yield "[hidden] " + " ".join(hidden[:50]) + (f" and {len(hidden) - 50} more" if len(hidden) > 50 else "")
    if sheet.panes_are_frozen and (sheet.horz_split_pos or sheet.vert_split_pos):
        sizes = [(sheet.horz_split_pos, "row"), (sheet.vert_split_pos, "column")]
        yield "[frozen] " + " and ".join(f"{size} {what}{'' if size == 1 else 's'}" for size, what in sizes if size)
    if "protected" in formulas:
        yield f"[protected] {formulas['protected']}"
    links = {}
    for link in sheet.hyperlink_list:
        target = link.url_or_path or ""
        target = target.decode("latin-1") if isinstance(target, bytes) else target
        place = link.textmark or ""
        key = (link.frowx, link.fcolx)
        links[cells_of(link.frowx, link.lrowx, link.fcolx, link.lcolx)] = (key, f"{target}#{place}" if target and place else target or place)
    for cells, (_, target) in sorted(links.items(), key=lambda item: item[1][0]):
        yield f"[link {cells}] {target}"
    for (row, column), note in sorted(sheet.cell_note_map.items()):
        yield f"[comment {xlrd.colname(column)}{row + 1}] {note.author or ''}: {common.without_author(note.text, note.author)}"


def cells_of(top, bottom, left, right):
    first, last = f"{xlrd.colname(left)}{top + 1}", f"{xlrd.colname(right)}{bottom + 1}"
    return first if first == last else f"{first}:{last}"


def joined(numbers):
    ranges = []
    for number in sorted(numbers):
        if ranges and ranges[-1][1] == number - 1:
            ranges[-1][1] = number
        else:
            ranges.append([number, number])
    return ranges


def show_cell(book, cell):
    if cell.ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK):
        return ""
    if cell.ctype == xlrd.XL_CELL_TEXT:
        return show_text(cell.value)
    if cell.ctype == xlrd.XL_CELL_BOOLEAN:
        return "TRUE" if cell.value else "FALSE"
    if cell.ctype == xlrd.XL_CELL_ERROR:
        return xlrd.error_text_from_code.get(cell.value, f"#{cell.value}")
    if cell.ctype == xlrd.XL_CELL_DATE:
        code = book.format_map[book.xf_list[cell.xf_index].format_key].format_str
        first = re.sub(r'"[^"]*"|\\.|_.|\*.', "", code).split(";")[0]
        if re.search(r"\[(h+|m+|s+)\]", first, re.I) and cell.value >= 0:
            return show_time(datetime.timedelta(seconds=round(cell.value * 86400, 3)))
        if 0 <= cell.value < 2958466:
            if cell.value < 1 and not book.datemode:
                return show_time(datetime.timedelta(seconds=round(cell.value * 86400, 3)))
            if int(cell.value) == 60 and not book.datemode:
                date = datetime.datetime(1900, 2, 28) + datetime.timedelta(days=cell.value - 60)
                return "1900-02-29" + (f" {show_time(date - datetime.datetime(1900, 2, 28))}" if cell.value % 1 else "")
            date = datetime.datetime(1904, 1, 1) if book.datemode else datetime.datetime(1899, 12, 31 if cell.value < 60 else 30)
            date += datetime.timedelta(milliseconds=round(cell.value * 86400000))
            time = date - datetime.datetime.combine(date.date(), datetime.time())
            return f"{date:%Y-%m-%d}" + (f" {show_time(time)}" if time else "")
    return common.sheet_number(cell.value)


if __name__ == "__main__":
    common.main(reference, program=common.IN_PLACE)
