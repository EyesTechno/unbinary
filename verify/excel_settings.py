"""Links, frozen rows and protection, with the functions of openpyxl. It drops the ranges that can be edited, so those come from the XML."""

import re

from excel_rules import MAIN, sheet_xml
from openpyxl.utils import range_boundaries
from openpyxl.worksheet._reader import WorksheetReader

ALLOWED = {
    "selectLockedCells": "select locked cells", "selectUnlockedCells": "select unlocked cells", "formatCells": "format cells",
    "formatColumns": "format columns", "formatRows": "format rows", "insertColumns": "insert columns", "insertRows": "insert rows",
    "insertHyperlinks": "insert links", "deleteColumns": "delete columns", "deleteRows": "delete rows", "sort": "sort",
    "autoFilter": "filter", "pivotTables": "use pivot tables", "objects": "edit objects", "scenarios": "edit scenarios",
}
LOCKED = {"lockStructure": "the list of sheets", "lockWindows": "the windows", "lockRevision": "the history of changes"}


def keep_links(self):
    """openpyxl gives each link to its cells, which loses the ranges, so this keeps them as they are in the file."""
    self.ws.links = [(link, self.ws._rels.get(link.id) if link.id else None) for link in self.parser.hyperlinks.hyperlink] if self.parser.hyperlinks else []


WorksheetReader.bind_hyperlinks = keep_links


def order(cells):
    left, top, _, _ = range_boundaries(cells)
    return top or 0, left or 0


def password(protection, *names):
    return "with a password" if any(getattr(protection, name, None) for name in names) else "without a password"


def setting_lines(path, sheet):
    pane = sheet.sheet_view.pane if sheet.views.sheetView else None
    if pane is not None and pane.state in ("frozen", "frozenSplit"):
        sizes = [(int(pane.ySplit or 0), "row"), (int(pane.xSplit or 0), "column")]
        parts = [f"{size} {what}{'' if size == 1 else 's'}" for size, what in sizes if size]
        if parts:
            yield f"[frozen] {' and '.join(parts)}"
    lock = sheet.protection
    if lock.sheet:
        allowed = [label for key, label in ALLOWED.items() if not getattr(lock, key)]
        yield f"[protected] {password(lock, 'password', 'hashValue')}, allows to {', '.join(allowed) or 'do nothing'}"
    for item in sheet_xml(path, sheet).iter(f"{MAIN}protectedRange"):
        cells = " ".join(sorted(item.get("sqref").split(), key=order))
        note = "with a password" if item.get("password") or item.get("hashValue") else "without a password"
        yield f"[can edit {cells}] {item.get('name')}, {note}"
    for link, rel in sorted(sheet.links, key=lambda item: order(item[0].ref)):
        target = (rel.Target if rel.TargetMode == "External" else rel.Target.lstrip("/")) if rel is not None else ""
        place = (f"#{link.location}" if target else link.location) if link.location else ""
        tooltip = re.sub("_x([0-9a-fA-F]{4})_", lambda match: chr(int(match[1], 16)), link.tooltip or "")
        yield f"[link {link.ref}] {target}{place}" + ("" if target or place else "(its target is missing)") + (f', message "{tooltip}"' if tooltip else "")


def workbook_lines(book):
    locked = [label for key, label in LOCKED.items() if getattr(book.security, key, None)]
    if locked:
        yield from ["", "== Protection", f"Locked: {', '.join(locked)}, {password(book.security, 'workbookPassword', 'workbookHashValue')}"]
