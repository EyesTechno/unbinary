import { quoted } from "./excel-rules.js";
import { child, relationships } from "./office.js";
import { sortRanges } from "./sheet.js";

// The parts of a sheet with where its links go, what does not move and what is locked.
export const SETTINGS = new Set(["s:sheetViews", "s:sheetProtection", "s:protectedRanges", "s:hyperlinks"]);

// What people can still do in a protected sheet, and if they can when the file does not say it.
const PERMISSIONS = {
  selectLockedCells: ["select locked cells", true],
  selectUnlockedCells: ["select unlocked cells", true],
  formatCells: ["format cells", false],
  formatColumns: ["format columns", false],
  formatRows: ["format rows", false],
  insertColumns: ["insert columns", false],
  insertRows: ["insert rows", false],
  insertHyperlinks: ["insert links", false],
  deleteColumns: ["delete columns", false],
  deleteRows: ["delete rows", false],
  sort: ["sort", false],
  autoFilter: ["filter", false],
  pivotTables: ["use pivot tables", false],
  objects: ["edit objects", true],
  scenarios: ["edit scenarios", true],
};
const LOCKS = { lockStructure: "the list of sheets", lockWindows: "the windows", lockRevision: "the history of changes" };

const isOn = (value) => value === "1" || value === "true";
const hasPassword = ({ password, hashValue, workbookPassword, workbookHashValue }) =>
  Boolean(password || hashValue || workbookPassword || workbookHashValue);
const count = (number, what) => `${number} ${what}${number === 1 ? "" : "s"}`;

export function* settingLines(elements, zip, sheet) {
  const itemsOf = (name) => elements.filter((item) => item.name === name).flatMap(({ children }) => children.filter((item) => item.name));

  const { xSplit, ySplit, state } = child(itemsOf("s:sheetViews")[0], "s:pane")?.attributes ?? {};
  // The others are only split, and each half still moves.
  if (state === "frozen" || state === "frozenSplit") {
    const [rows, columns] = [Number(ySplit) || 0, Number(xSplit) || 0];
    const parts = [rows && count(rows, "row"), columns && count(columns, "column")];
    if (rows || columns) yield `[frozen] ${parts.filter(Boolean).join(" and ")}`;
  }

  for (const { name, attributes } of elements) {
    if (name !== "s:sheetProtection" || !isOn(attributes.sheet)) continue;
    const allowed = Object.entries(PERMISSIONS)
      .filter(([key, [, normal]]) => (attributes[key] === undefined ? normal : !isOn(attributes[key])))
      .map(([, [label]]) => label);
    yield `[protected] ${passwordNote(attributes)}, allows to ${allowed.join(", ") || "do nothing"}`;
  }
  for (const { name, attributes } of itemsOf("s:protectedRanges")) {
    if (name !== "s:protectedRange") continue;
    yield `[can edit ${sortRanges((attributes.sqref ?? "").split(/\s+/)).join(" ")}] ${attributes.name ?? "(no name)"}, ${passwordNote(attributes)}`;
  }

  yield* linkLines(itemsOf("s:hyperlinks"), relationships(zip, sheet));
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
    const place = location ? (target ? `#${location}` : location) : "";
    if (!lines.has(ref)) lines.set(ref, []);
    lines.get(ref).push(`[link ${ref}] ${target + place || "(its target is missing)"}${tooltip ? `, message ${quoted(tooltip)}` : ""}`);
  }
  return sortRanges([...lines.keys()]).flatMap((ref) => lines.get(ref));
}

// What the protection of the whole workbook locks, from its element.
export function workbookLocks(attributes) {
  const locked = Object.entries(LOCKS).filter(([key]) => isOn(attributes[key]));
  if (locked.length === 0) return [];
  return [`Locked: ${locked.map(([, label]) => label).join(", ")}, ${passwordNote(attributes)}`];
}

// Not the password or its hash, which can be used to find it.
const passwordNote = (attributes) => (hasPassword(attributes) ? "with a password" : "without a password");
