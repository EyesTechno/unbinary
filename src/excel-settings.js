import { quoted } from "./excel-rules.js";
import { child, isTrue, relationships } from "./office.js";
import { list, say } from "./phrase.js";
import { sortRanges } from "./sheet.js";

// The parts of a sheet with where its links go, what does not move and what is locked.
export const SETTINGS = new Set(["s:sheetViews", "s:sheetProtection", "s:protectedRanges", "s:hyperlinks"]);

// What people can still do in a protected sheet, and if they can when the file does not say it.
const PERMISSIONS = {
  selectLockedCells: [say`select locked cells`, true],
  selectUnlockedCells: [say`select unlocked cells`, true],
  formatCells: [say`format cells`, false],
  formatColumns: [say`format columns`, false],
  formatRows: [say`format rows`, false],
  insertColumns: [say`insert columns`, false],
  insertRows: [say`insert rows`, false],
  insertHyperlinks: [say`insert links`, false],
  deleteColumns: [say`delete columns`, false],
  deleteRows: [say`delete rows`, false],
  sort: [say`sort`, false],
  autoFilter: [say`filter`, false],
  pivotTables: [say`use pivot tables`, false],
  objects: [say`edit objects`, true],
  scenarios: [say`edit scenarios`, true],
};
const LOCKS = {
  lockStructure: say`the list of sheets`,
  lockWindows: say`the windows`,
  lockRevision: say`the history of changes`,
};

const hasPassword = ({ password, hashValue, workbookPassword, workbookHashValue }) =>
  Boolean(password || hashValue || workbookPassword || workbookHashValue);

// `rows` and `columns` do not move, or undefined if there are none.
export function frozenLine(rows, columns) {
  const parts = [
    rows && (rows === 1 ? say`${rows} row` : say`${rows} rows`),
    columns && (columns === 1 ? say`${columns} column` : say`${columns} columns`),
  ].filter(Boolean);
  return parts.length > 0 ? say`[frozen] ${list(parts, say` and `)}` : undefined;
}

export function* settingLines(elements, zip, sheet) {
  const itemsOf = (name) => {
    const found = elements.filter((item) => item.name === name);
    return found.flatMap(({ children }) => children.filter((item) => item.name));
  };

  const { xSplit, ySplit, state } = child(itemsOf("s:sheetViews")[0], "s:pane")?.attributes ?? {};
  // The others are only split, and each half still moves.
  if (state === "frozen" || state === "frozenSplit") {
    const line = frozenLine(Number(ySplit) || 0, Number(xSplit) || 0);
    if (line) yield line;
  }

  for (const { name, attributes } of elements) {
    if (name !== "s:sheetProtection" || !isTrue(attributes.sheet)) continue;
    const allowed = list(permissionsOf(attributes)) || say`do nothing`;
    yield say`[protected] ${passwordNote(attributes)}, allows to ${allowed}`;
  }
  for (const { name, attributes } of itemsOf("s:protectedRanges")) {
    if (name !== "s:protectedRange") continue;
    const cells = sortRanges((attributes.sqref ?? "").split(/\s+/)).join(" ");
    yield say`[can edit ${cells}] ${attributes.name ?? say`(no name)`}, ${passwordNote(attributes)}`;
  }

  yield* linkLines(itemsOf("s:hyperlinks"), relationships(zip, sheet));
}

// The file says what is locked, and not what is allowed.
function permissionsOf(attributes) {
  const allowed = Object.entries(PERMISSIONS).filter(([key, [, normal]]) =>
    attributes[key] === undefined ? normal : !isTrue(attributes[key]),
  );
  return allowed.map(([, [label]]) => label);
}

function linkLines(items, links) {
  const lines = new Map();
  // Excel allows 65,530 links in a sheet, so looking through all of them for each one takes too long.
  const byId = new Map(links.map((link) => [link.id, link]));
  for (const { name, attributes } of items) {
    if (name !== "s:hyperlink") continue;
    const { ref = "", "r:id": id, location, tooltip } = attributes;
    const link = id === undefined ? undefined : byId.get(id);
    const target = link?.url ?? link?.part ?? "";
    // A place in this file, or in the one that it links to.
    const place = target && location ? `#${location}` : (location ?? "");
    if (!lines.has(ref)) lines.set(ref, []);
    const line = say`[link ${ref}] ${target + place || say`(its target is missing)`}`;
    lines.get(ref).push(tooltip ? say`${line}, message ${quoted(tooltip)}` : line);
  }
  return sortRanges([...lines.keys()]).flatMap((ref) => lines.get(ref));
}

// What the protection of the whole workbook locks, from its element.
export function workbookLocks(attributes) {
  const locked = Object.entries(LOCKS).filter(([key]) => isTrue(attributes[key]));
  if (locked.length === 0) return [];
  return [say`Locked: ${list(locked.map(([, label]) => label))}, ${passwordNote(attributes)}`];
}

// Not the password or its hash, which can be used to find it.
const passwordNote = (attributes) => (hasPassword(attributes) ? say`with a password` : say`without a password`);
