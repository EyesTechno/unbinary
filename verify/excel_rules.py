"""The rules and tables of a sheet, with the functions of openpyxl. It drops the newer rules, so those come from the XML."""

import posixpath
import zipfile
from xml.etree import ElementTree

from excel_styles import code, color, text
from openpyxl.cell import Cell
from openpyxl.styles import Font
from openpyxl.styles.differential import DifferentialStyle
from openpyxl.utils import range_boundaries
from openpyxl.worksheet.cell_range import MultiCellRange

NEW = "{http://schemas.microsoft.com/office/spreadsheetml/2009/9/main}"
CELLS = "{http://schemas.microsoft.com/office/excel/2006/main}"
MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
SIGNS = {
    "between": "between", "notBetween": "not between", "equal": "=", "notEqual": "<>", "greaterThan": ">", "lessThan": "<",
    "greaterThanOrEqual": ">=", "lessThanOrEqual": "<=",
}
KINDS = {"whole": "whole number", "decimal": "number", "textLength": "text length", "custom": "formula"}
FIXED = {
    "duplicateValues": "duplicate", "uniqueValues": "unique", "containsBlanks": "blank", "notContainsBlanks": "not blank",
    "containsErrors": "error", "notContainsErrors": "not an error",
}
WORDS = {"containsText": "contains", "notContainsText": "does not contain", "beginsWith": "begins with", "endsWith": "ends with"}


def rule_lines(path, sheet):
    if sheet.auto_filter.ref:
        yield f"[filter {sheet.auto_filter.ref}]"
    rules = [(rule.priority, str(cells.sqref), rule, rule.dxf) for cells in sheet.conditional_formatting for rule in cells.rules]
    checks = [(str(check.sqref), check) for check in sheet.data_validations.dataValidation]
    for element in sheet_xml(path, sheet).findall(f"{MAIN}extLst"):
        for cells in element.iter(f"{NEW}conditionalFormatting"):
            for rule in cells.iter(f"{NEW}cfRule"):
                if rule.get("type") != "dataBar":
                    rules.append((int(rule.get("priority", 0)), cells.findtext(f"{CELLS}sqref"), New(rule), new_format(rule)))
        for check in element.iter(f"{NEW}dataValidation"):
            checks.append((check.findtext(f"{CELLS}sqref"), New(check)))
    # openpyxl changes the order, so both go by row and column.
    order = lambda cells: " ".join(map(str, sorted(MultiCellRange(cells).ranges, key=lambda item: (item.min_row, item.min_col))))
    for _, cells, rule, change in sorted(rules, key=lambda item: item[0]):
        shown = change_text(sheet, change)
        yield f"[conditional {order(cells)}] {condition(rule)}" + (f": {shown}" if shown else "") + (", and stop" if rule.stopIfTrue else "")
    for cells, check in checks:
        yield f"[validation {order(cells)}] {validation(check)}"
    for table in sorted(sheet.tables.values(), key=lambda table: range_boundaries(table.ref)[1::-1]):
        yield f"[table {table.displayName} {table.ref}] " + " | ".join(column(item, table) for item in table.tableColumns)


class New:
    """Reads an element of the newer rules with the names that openpyxl uses for the others."""

    def __init__(self, element):
        self.element = element

    def __getattr__(self, key):
        value = self.element.get("type" if key == "type" else key)
        if key in ("formula1", "formula2"):
            return self.element.findtext(f"{NEW}{key}/{CELLS}f")
        if key == "formula":
            return [item.text or "" for item in self.element.findall(f"{CELLS}f")]
        if key in ("allow_blank", "allowBlank", "showErrorMessage", "showDropDown", "stopIfTrue", "reverse"):
            return self.element.get("allowBlank" if key == "allow_blank" else key) in ("1", "true")
        if key == "iconSet" and self.element.tag == f"{NEW}cfRule":
            return New(self.element.find(f"{NEW}iconSet"))
        if key == "cfvo":
            return [New(item) for item in self.element.findall(f"{NEW}cfvo")]
        if key == "val":
            return self.element.findtext(f"{CELLS}f")
        return value


def sheet_xml(path, sheet):
    with zipfile.ZipFile(path) as file:
        book = next(name for name in file.namelist() if name.lower().endswith("workbook.xml"))
        links = ElementTree.fromstring(file.read(posixpath.join(posixpath.dirname(book), "_rels", posixpath.basename(book) + ".rels")))
        targets = {link.get("Id"): link.get("Target") for link in links}
        for item in ElementTree.fromstring(file.read(book)).iter(f"{MAIN}sheet"):
            if item.get("name") == sheet.title:
                target = next(targets[value] for key, value in item.attrib.items() if key.endswith("}id"))
                part = posixpath.normpath(posixpath.join("/", posixpath.dirname(book), target))[1:]
                return ElementTree.fromstring(file.read(part))
    return ElementTree.Element("missing")


def new_format(rule):
    element = rule.find(f"{NEW}dxf")
    return None if element is None else DifferentialStyle.from_tree(element)


def change_text(sheet, change):
    if change is None:
        return ""
    plain = Font()
    plain.name = plain.sz = plain.color = None
    found = [f"number format {code(change.numFmt.formatCode)}"] if change.numFmt else []
    for key in ("font", "fill", "border"):
        value = getattr(change, key)
        cell = Cell(sheet, 1, 1)
        cell.font = value if key == "font" and value else plain
        if key == "fill" and value and value.tagname == "patternFill" and value.fill_type in (None, "solid"):
            found.append(f"fill {color(value.bgColor if has(value, 'bgColor') else value.fgColor)}")
        elif value:
            setattr(cell, key, value)
            found.append(text(cell, plain))
    return ", ".join(part for part in found if part)


def has(fill, key):
    value = getattr(fill, key)
    return value is not None and not (value.type == "rgb" and value.rgb == "00000000")


def compare(sign, values):
    values = [value or "" for value in values]
    return f"{SIGNS[sign]} {values[0]}" + (f" and {values[1]}" if sign in ("between", "notBetween") else "")


def quoted(*parts):
    return '"' + ": ".join(part for part in parts if part) + '"'


def validation(check):
    kind = check.type or "none"
    found = [f"{KINDS.get(kind, kind)} {(check.formula1 or '').strip()}"]
    if kind == "none":
        found = ["any value"]
    elif kind not in ("list", "custom"):
        found = [f"{KINDS.get(kind, kind)} {compare(check.operator or 'between', (check.formula1, check.formula2))}"]
    if kind != "none" and not check.allow_blank:
        found.append("not blank")
    if kind == "list" and check.showDropDown:
        found.append("without a menu")
    if kind != "none" and not check.showErrorMessage:
        found.append("accepts other values")
    if check.errorStyle not in (None, "stop"):
        found.append(f"only a {check.errorStyle}")
    if check.promptTitle or check.prompt:
        found.append(f"message {quoted(check.promptTitle, check.prompt)}")
    if check.errorTitle or check.error:
        found.append(f"error {quoted(check.errorTitle, check.error)}")
    return ", ".join(found)


def limit(item):
    value = "" if item.type in ("min", "max") or item.val is None else item.val
    return f"{item.type} {value:g}" if isinstance(value, float) else f"{item.type} {value}".rstrip()


def condition(rule):
    kind, formulas = rule.type, [item.strip() for item in rule.formula]
    if kind in FIXED:
        return FIXED[kind]
    if kind in WORDS and rule.text:
        return f"{WORDS[kind]} {rule.text if rule.text[0] == chr(34) else quoted(rule.text)}"
    if kind == "cellIs":
        return f"value {compare(rule.operator, formulas)}"
    if kind == "expression" or kind in WORDS:
        return f"={formulas[0]}"
    if kind == "top10":
        return f"{'bottom' if rule.bottom else 'top'} {rule.rank}{'%' if rule.percent else ''}"
    if kind == "aboveAverage":
        where = "below" if rule.aboveAverage is False else "above"
        return where + (" or equal to" if rule.equalAverage else "") + " average" + (f" by {rule.stdDev} deviations" if rule.stdDev else "")
    if kind == "timePeriod":
        return f"date {rule.timePeriod}"
    if kind == "colorScale":
        return "colors " + " to ".join(f"{limit(item)} {color(shade)}" for item, shade in zip(rule.colorScale.cfvo, rule.colorScale.color))
    if kind == "dataBar":
        return f"bars {' to '.join(limit(item) for item in rule.dataBar.cfvo)} {color(rule.dataBar.color)}"
    icons = rule.iconSet
    return f"icons {icons.iconSet or '3TrafficLights1'}{' reversed' if icons.reverse else ''} from {', '.join(limit(item) for item in icons.cfvo)}"


def column(item, table):
    formula = f" ={item.calculatedColumnFormula.attr_text}" if item.calculatedColumnFormula else ""
    total = item.totalsRowFunction or (item.totalsRowLabel and quoted(item.totalsRowLabel))
    if item.totalsRowFormula:
        total = f"={item.totalsRowFormula.attr_text}"
    return f"{item.name}{formula}" + (f" ({total})" if total and total != "none" and table.totalsRowCount else "")
