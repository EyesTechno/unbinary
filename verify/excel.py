"""Compares with openpyxl: `pip install openpyxl`."""

import datetime
import posixpath
import re
import warnings
import zipfile
from xml.etree import ElementTree

import common
import openpyxl
from excel_rules import rule_lines
from excel_settings import setting_lines, workbook_lines
from excel_styles import format_lines, normal_format, other_lines, use_palette
from graphics import chart
from lxml import etree
from openpyxl.chartsheet import Chartsheet
from openpyxl.worksheet._reader import WorksheetReader
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula
from properties import zip_parts

THREADS = "{http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments}"

warnings.filterwarnings("ignore")
# openpyxl drops what merged cells hide, but it is in the file.
WorksheetReader.bind_merged_cells = lambda self: setattr(self.ws, "merged", self.parser.merged_cells and self.parser.merged_cells.mergeCell)


def reference(path):
    formulas = openpyxl.load_workbook(path)
    use_palette(formulas)
    values = openpyxl.load_workbook(path, data_only=True)
    macros = macro_sheets(path)
    first = True
    for sheet in formulas._sheets:
        if not first:
            yield ""
        first = False
        notes = ["chart"] if isinstance(sheet, Chartsheet) else []
        notes += ["macros"] if sheet.title in macros else []
        notes += [sheet.sheet_state] if sheet.sheet_state != "visible" else []
        yield f"== Sheet: {sheet.title}" + (f" ({', '.join(notes)})" if notes else "")
        if not isinstance(sheet, Chartsheet):
            yield from sheet_lines(path, sheet, values[sheet.title])
        yield from chart_lines(path, sheet.title)
    names = list(name_lines(path))
    if names:
        yield from ["", "== Names", *names]
    yield from workbook_lines(formulas)
    # Without styles, openpyxl uses its own.
    with zipfile.ZipFile(path) as file:
        has_styles = any(b"cellXfs" in file.read(name) for name in file.namelist() if name.lower().endswith("styles.xml"))
    if normal := has_styles and normal_format(formulas):
        yield from ["", "== Normal format", normal]
    yield from zip_parts(path)


def workbook_xml(path, end="workbook.xml"):
    with zipfile.ZipFile(path) as file:
        return ElementTree.fromstring(file.read(next(name for name in file.namelist() if name.lower().endswith(end))))


def macro_sheets(path):
    """openpyxl reads them as normal sheets."""
    links = {link.get("Id") for link in workbook_xml(path, "workbook.xml.rels") if "acrosheet" in link.get("Type")}
    sheets = workbook_xml(path).iter()
    return {item.get("name") for item in sheets if item.tag.endswith("}sheet") and links & set(item.attrib.values())}


def name_lines(path):
    """From the XML, because openpyxl leaves some names out and changes their order."""
    root = workbook_xml(path)
    space = root.tag.split("}")[0] + "}"
    titles = [sheet.get("name") for sheet in root.iter(f"{space}sheet")]
    for name in root.iter(f"{space}definedName"):
        if name.get("name") == "_xlnm._FilterDatabase" or ".wvu." in name.get("name"):
            continue
        sheet = name.get("localSheetId")
        yield f"{name.get('name')}{f' ({titles[int(sheet)]})' if sheet else ''}: {name.text or ''}"


def sheet_lines(path, sheet, values):
    # Before the rows, because openpyxl adds the cells that are not there when it goes through them.
    formats = list(format_lines(sheet.parent, sheet))
    last = 0
    for number, row in enumerate(sheet.iter_rows(min_row=1, min_col=1), 1):
        cells = []
        for cell in row:
            text = show_cell(cell.value, values[cell.coordinate])
            if text:
                cells.append(f"{cell.column_letter}: {text}")
        if cells:
            if number - last > 1:
                empty = number - last - 1
                yield f"({empty} empty {'row' if empty == 1 else 'rows'})"
            yield " | ".join(cells)
            last = number
    yield from formats
    yield from other_lines(sheet)
    yield from setting_lines(path, sheet)
    yield from rule_lines(path, sheet)
    threads = list(read_threads(path, sheet))
    cells = {cell for cell, _, _ in threads}
    comments = [cell for row in sheet.iter_rows() for cell in row if cell.comment]
    for cell in comments:
        author = cell.comment.author or ""
        if not (author.startswith("tc=") and cell.coordinate in cells):
            yield f"[comment {cell.coordinate}] {author}: {common.without_author(cell.comment.text, author)}"
    for cell, author, text in threads:
        yield f"[comment {cell}] {author}: {text}"
    for text in shape_texts(path, sheet):
        yield f"[shape] {text}"


def shape_texts(path, sheet):
    """From the XML, because openpyxl does not keep the shapes."""
    drawing, text = (f"{{http://schemas.openxmlformats.org/drawingml/2006/{name}}}" for name in ("spreadsheetDrawing", "main"))
    parts = [rel.Target.lstrip("/") for rel in sheet._rels if rel.Type.endswith("/drawing")]
    with zipfile.ZipFile(path) as file:
        for part in parts:
            for body in ElementTree.fromstring(file.read(part)).iter(f"{drawing}txBody"):
                lines = [paragraph_text(item, text) for item in body.iterfind(f"{text}p")]
                if any(lines):
                    yield "<br>".join(lines)


def chart_lines(path, title):
    """From the XML, because openpyxl does not keep all that charts have."""
    rel = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    with zipfile.ZipFile(path) as file:
        book = next(part for kind, part in linked(file, "").values() if kind == "officeDocument")
        sheets = {item.get("name"): item.get(rel) for item in etree.fromstring(file.read(book)).iter("{*}sheet")}
        _, sheet = linked(file, book).get(sheets.get(title), (None, ""))
        for drawing in (part for kind, part in linked(file, sheet).values() if kind == "drawing"):
            links = linked(file, drawing)
            ids = [value for item in etree.fromstring(file.read(drawing)).iter() for value in item.attrib.values() if value in links]
            for kind, part in dict.fromkeys(links[key] for key in ids):
                if kind in ("chart", "chartEx"):
                    yield from chart(etree.fromstring(file.read(part)), title)


def linked(file, part):
    """The kind and the path of what a part links to, by its id."""
    folder, name = posixpath.split(part)
    links = posixpath.join(folder, "_rels", f"{name}.rels")
    rels = etree.fromstring(file.read(links)) if links in file.namelist() else []
    path = lambda rel: posixpath.normpath(posixpath.join("/", folder, rel.get("Target"))).lstrip("/")
    return {rel.get("Id"): (rel.get("Type").split("/")[-1], path(rel)) for rel in rels}


def paragraph_text(paragraph, space):
    parts = (item for item in paragraph.iter() if item.tag in (f"{space}t", f"{space}br"))
    return "".join("<br>" if item.tag == f"{space}br" else item.text or "" for item in parts).strip()


def read_threads(path, sheet):
    """From the XML, because openpyxl only reads the copy of the comments with replies for old versions."""
    parts = [rel.Target.lstrip("/") for rel in sheet._rels if rel.Type.endswith("/threadedComment")]
    if not parts:
        return
    people = {item.get("id"): item.get("displayName") for item in workbook_xml(path, "persons/person.xml").iter(f"{THREADS}person")}
    with zipfile.ZipFile(path) as file:
        for part in parts:
            for item in ElementTree.fromstring(file.read(part)).iter(f"{THREADS}threadedComment"):
                yield item.get("ref"), people.get(item.get("personId"), ""), item.findtext(f"{THREADS}text", "")


def show_cell(formula, cell):
    value = show_value(cell)
    if isinstance(formula, ArrayFormula):
        formula = "{=" + (formula.text or "").removeprefix("=") + "}"
    elif isinstance(formula, DataTableFormula):
        formula = "{data table " + formula.ref + "}"
    elif not (isinstance(formula, str) and formula.startswith("=") and formula != cell.value):
        return value
    elif cell.data_type == "e" and formula == f"={value}":
        return value
    return f"{formula} -> {value}" if value else formula


def show_value(cell):
    value = cell.value
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value).upper()
    if isinstance(value, datetime.timedelta):
        return show_time(value)
    if isinstance(value, datetime.time):
        return show_time(datetime.datetime.combine(datetime.date.min, value) - datetime.datetime.min)
    if isinstance(value, datetime.datetime):
        time = value - datetime.datetime.combine(value.date(), datetime.time())
        return f"{value:%Y-%m-%d}" + (f" {show_time(time)}" if time else "")
    if isinstance(value, (int, float)):
        return common.sheet_number(value)
    if cell.data_type == "e":
        return value
    return show_text(value)


def show_time(time):
    seconds, thousandths = divmod(round(time.total_seconds() * 1000), 1000)
    text = f"{seconds // 3600:02}:{seconds // 60 % 60:02}:{seconds % 60:02}"
    return text + (f".{thousandths:03}" if thousandths else "")


def show_text(raw):
    text = re.sub("_x([0-9a-fA-F]{4})_", lambda match: chr(int(match[1], 16)), raw)
    if not text:
        return ""
    number = re.fullmatch(r"\s*([+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?|[+-]?Infinity|0x[\da-f]+|0b[01]+|0o[0-7]+)?\s*", text, re.I)
    like_date = re.fullmatch(r"-?\d+[-:]\d[^\n\r\u2028\u2029]*", text)
    if number or like_date or text in ("TRUE", "FALSE") or text != text.strip() or text[0] in '="#{':
        return f'"{text}"'
    return text


if __name__ == "__main__":
    common.main(reference, program=common.IN_PLACE)
