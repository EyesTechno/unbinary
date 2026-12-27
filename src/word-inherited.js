// What a style says again, although it would be the same without it. Word only writes what is different from the style
// it is based on, and LibreOffice writes much more, so each style changed from one to the other.
import { child } from "./office.js";

const GROUPS = { __proto__: null, paragraph: ["w:pPr", "w:rPr"], table: ["w:tblPr"] };
// What is the case if nothing says it.
const DEFAULTS = {
  "w:color": "auto",
  "w:highlight": "none",
  "w:jc": "left",
  "w:kern": "0",
  "w:outlineLvl": "9",
  "w:position": "0",
  "w:spacing": "0",
  "w:sz": "20",
  "w:szCs": "20",
  "w:tblInd": "0",
  "w:u": "none",
  "w:vertAlign": "baseline",
  "w:w": "100",
};
const OFF_BY_DEFAULT = [
  ...["b", "bCs", "bidi", "caps", "contextualSpacing", "dstrike", "emboss", "i", "iCs", "imprint", "keepLines"],
  ...["keepNext", "mirrorIndents", "outline", "pageBreakBefore", "shadow", "smallCaps", "strike"],
  ...["suppressAutoHyphens", "suppressLineNumbers", "suppressOverlap", "topLinePunct", "vanish"],
];
const ON_BY_DEFAULT = [
  ...["adjustRightInd", "autoSpaceDE", "autoSpaceDN", "kinsoku", "overflowPunct", "snapToGrid", "widowControl"],
  "wordWrap",
];
const SWITCHES = new Map([
  ...OFF_BY_DEFAULT.map((name) => [`w:${name}`, "off"]),
  ...ON_BY_DEFAULT.map((name) => [`w:${name}`, "on"]),
]);
const OFF = new Set(["0", "false", "off"]);
// The same side, with the name that some programs give it.
const SIDES = { __proto__: null, start: "left", end: "right" };
const FONT_SLOTS = { ascii: "w:asciiTheme", hAnsi: "w:hAnsiTheme", eastAsia: "w:eastAsiaTheme", cs: "w:cstheme" };

// The elements that say several things, where one can be repeated and another not. Each thing has its value and the
// attributes that say it.
const SEVERAL = {
  "w:spacing": ({ "w:line": line, "w:lineRule": rule = "auto", ...others }) => {
    const things = eachAlone(others);
    if (line !== undefined) things.line = [`${line} ${rule}`, ["w:line", "w:lineRule"]];
    return things;
  },
  "w:ind": ({ "w:hanging": hanging, "w:firstLine": first, ...others }) => {
    const things = eachAlone(others);
    const names = ["w:hanging", "w:firstLine"];
    // A first line of 0 also ends the hanging one of another style.
    if (Number(hanging ?? 0)) things.first = [`hanging ${hanging}`, names];
    else if (first !== undefined || hanging !== undefined) things.first = [first ?? hanging, names];
    return things;
  },
  "w:lang": (attributes) => eachAlone(attributes),
  "w:rFonts": (attributes) => {
    const things = {};
    for (const [slot, theme] of Object.entries(FONT_SLOTS)) {
      // The one of the theme wins if there are both.
      const value = attributes[theme] === undefined ? attributes[`w:${slot}`] : `${attributes[theme]} (theme)`;
      if (value !== undefined) things[slot] = [value, [`w:${slot}`, theme]];
    }
    return things;
  },
};
const SEVERAL_DEFAULTS = {
  "w:spacing": { before: "0", after: "0", line: "240 auto" },
  "w:ind": { left: "0", right: "0", first: "0" },
};

function eachAlone(attributes) {
  const things = {};
  for (const [key, value] of Object.entries(attributes)) {
    const name = key.slice(key.indexOf(":") + 1);
    things[SIDES[name] ?? name] = [value, [key]];
  }
  return things;
}

// In the text, "w:spacing" is the space between letters.
const saysSeveral = (item, group) => item.name in SEVERAL && !(item.name === "w:spacing" && group === "w:rPr");

// The style without what it repeats. `family` has the ones that it is based on, the nearest first, and then the
// defaults of the document. `inTables` is what saidByTables gives.
export function withoutInherited(style, type, family, inTables) {
  const isInList = [style, ...family].some((item) => child(child(item, "w:pPr"), "w:numPr"));
  const children = style.children.map((group) => {
    if (!GROUPS[type]?.includes(group.name)) return group;
    const before = family.map((item) => groupOf(item, group.name)).filter(Boolean);
    const items = group.children.map((item) => {
      // A list has its own indents, and the style can take them away.
      if (!item.name || (item.name === "w:ind" && isInList)) return item;
      if (item.name === "w:tabs" && !inTables.has("w:tabs")) return withoutEmptyTabs(item, before);
      if (saysSeveral(item, group.name)) return withoutRepeated(item, before, inTables);
      return inTables.has(item.name) || !isRepeated(item, before) ? item : undefined;
    });
    return { ...group, children: items.filter((item) => item !== undefined) };
  });
  return { ...style, children };
}

// The defaults have each group inside another one.
const groupOf = (item, name) => child(item, name) ?? child(child(item, `${name}Default`), name);

function isRepeated(item, before) {
  const inherited = before.map((group) => child(group, item.name)).find(Boolean);
  return meaning(item) === (inherited ? meaning(inherited) : (SWITCHES.get(item.name) ?? DEFAULTS[item.name]));
}

function meaning({ name, attributes, children }) {
  const value = attributes["w:val"];
  if (SWITCHES.has(name)) return OFF.has(value) ? "off" : "on";
  if (name === "w:jc") return SIDES[value] ?? value;
  if (name === "w:tblInd") return attributes["w:w"];
  if (name in DEFAULTS && Object.keys(attributes).length === 1) return value;
  return JSON.stringify([attributes, children]).replaceAll('"w:start"', '"w:left"').replaceAll('"w:end"', '"w:right"');
}

function withoutRepeated(item, before, inTables) {
  const read = SEVERAL[item.name];
  const inherited = before.map((group) => read(child(group, item.name)?.attributes ?? {}));
  const attributes = { ...item.attributes };
  for (const [thing, [value, names]] of Object.entries(read(item.attributes))) {
    if (inTables.has(`${item.name} ${thing}`)) continue;
    const nearest = inherited.find((things) => Object.hasOwn(things, thing));
    const other = nearest ? nearest[thing][0] : SEVERAL_DEFAULTS[item.name]?.[thing];
    if (value === other) for (const name of names) delete attributes[name];
  }
  return Object.keys(attributes).length > 0 ? { ...item, attributes } : undefined;
}

// Without the tabs that it takes away from a place where the others have none.
function withoutEmptyTabs(item, before) {
  const tabsOf = (tabs) => (tabs?.children ?? []).filter(({ name }) => name === "w:tab");
  const inherited = before.flatMap((group) => tabsOf(child(group, "w:tabs")));
  const places = new Set(inherited.map(({ attributes }) => attributes["w:pos"]));
  const children = tabsOf(item).filter(({ attributes: { "w:val": kind, "w:pos": at } }) => {
    return kind !== "clear" || places.has(at);
  });
  return children.length > 0 ? { ...item, children } : undefined;
}

// What the styles of tables say about their text. A paragraph in a table takes it, unless its style says something, so
// there it is not the same without it.
export function saidByTables(styles) {
  const parts = styles
    .filter(({ attributes }) => attributes["w:type"] === "table")
    .flatMap((style) => [style, ...style.children.filter(({ name }) => name === "w:tblStylePr")]);
  return new Set(parts.flatMap((part) => GROUPS.paragraph.flatMap((group) => thingsSaid(child(part, group), group))));
}

function thingsSaid(element, group) {
  const items = (element?.children ?? []).filter(({ name }) => name);
  return items.flatMap((item) => {
    if (!saysSeveral(item, group)) return [item.name];
    return Object.keys(SEVERAL[item.name](item.attributes)).map((thing) => `${item.name} ${thing}`);
  });
}
