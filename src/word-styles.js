import { child, descendants, isTrue } from "./office.js";
import { compareTexts } from "./order.js";
import { isSame, list, say, word } from "./phrase.js";

// What only changes the menus of Word, or changes on its own.
const SKIP = new Set(
  ["name", "aliases", "basedOn", "next", "link", "autoRedefine", "hidden", "uiPriority", "semiHidden", "unhideWhenUsed"]
    .concat("qFormat", "locked", "personal", "personalCompose", "personalReply", "rsid")
    .map((name) => `w:${name}`),
);
const GROUPS = new Set(["w:rPr", "w:pPr", "w:tblPr", "w:trPr", "w:tcPr", "w:rPrDefault", "w:pPrDefault"]);
const BORDERS = new Set(["w:pBdr", "w:tblBorders", "w:tcBorders"]);
// What each one says if it is on, and if it is off.
const SWITCHES = {
  "w:b": [say`bold`, say`not bold`],
  "w:bCs": [say`cs bold`, say`not cs bold`],
  "w:caps": [say`all caps`, say`not all caps`],
  "w:contextualSpacing": [
    say`no space between paragraphs of this style`,
    say`not no space between paragraphs of this style`,
  ],
  "w:dstrike": [say`double strikethrough`, say`not double strikethrough`],
  "w:i": [say`italic`, say`not italic`],
  "w:iCs": [say`cs italic`, say`not cs italic`],
  "w:keepLines": [say`keep lines together`, say`not keep lines together`],
  "w:keepNext": [say`keep with next`, say`not keep with next`],
  "w:pageBreakBefore": [say`page break before`, say`not page break before`],
  "w:smallCaps": [say`small caps`, say`not small caps`],
  "w:strike": [say`strikethrough`, say`not strikethrough`],
  "w:vanish": [say`hidden`, say`not hidden`],
  "w:widowControl": [say`widow control`, say`not widow control`],
};
// The same setting for scripts such as Arabic. Word writes both, so one is enough if they are equal.
const PAIRS = { "w:bCs": "w:b", "w:iCs": "w:i", "w:szCs": "w:sz" };
const FONTS = {
  ascii: (name) => say`font ${name}`,
  hAnsi: (name) => say`hAnsi font ${name}`,
  eastAsia: (name) => say`eastAsia font ${name}`,
  cs: (name) => say`cs font ${name}`,
};

const USES = new Set(["w:pStyle", "w:rStyle", "w:tblStyle"]);

// The ids of the styles that the paragraphs, words and tables of these parts have.
export function stylesIn(roots) {
  const used = new Set();
  for (const root of roots) {
    for (const { name, attributes } of descendants(root)) if (USES.has(name)) used.add(attributes["w:val"]);
  }
  return used;
}

// One line for each style that is used, by name: "Title (paragraph, based on Normal): font Arial, 20 pt, bold". Programs
// add and take away the others on their own. Without `used`, it shows all of them.
export function styleLines(root, used) {
  const all = root.children.filter(({ name }) => name === "w:style");
  const styles = used ? onlyUsed(all, used) : all;
  const nameOf = (style) => child(style, "w:name")?.attributes["w:val"] ?? style.attributes["w:styleId"] ?? "";
  const names = new Map(all.map((style) => [style.attributes["w:styleId"], nameOf(style)]));

  const lines = styles.map((style) => {
    const base = child(style, "w:basedOn")?.attributes["w:val"];
    const type = word(style.attributes["w:type"] ?? "paragraph");
    const name = nameOf(style);
    if (base === undefined) return withSettings(say`${name} (${type})`, style);
    return withSettings(say`${name} (${type}, based on ${names.get(base) ?? base})`, style);
  });
  lines.sort(compareTexts);
  const defaults = child(root, "w:docDefaults");
  return defaults ? [withSettings(say`Defaults`, defaults), ...lines] : lines;
}

// With the ones that they are based on, and the ones of what has no style of its own. What uses the styles of lists is in
// another part.
function onlyUsed(styles, used) {
  const byId = new Map(styles.map((style) => [style.attributes["w:styleId"], style]));
  const shown = new Set();
  const baseOf = (style) => byId.get(child(style, "w:basedOn")?.attributes["w:val"]);
  for (const style of styles) {
    const { "w:styleId": id, "w:type": type, "w:default": isDefault } = style.attributes;
    if (!used.has(id) && type !== "numbering" && !isTrue(isDefault)) continue;
    for (let next = style; next && !shown.has(next); next = baseOf(next)) shown.add(next);
  }
  return styles.filter((style) => shown.has(style));
}

function withSettings(label, element) {
  const settings = describeAll(element);
  return settings ? say`${label}: ${settings}` : label;
}

const elementsOf = ({ children }) => children.filter(({ name }) => name && !SKIP.has(name));

const describeAll = (element) =>
  list(
    elementsOf(element)
      .flatMap((item) => describe(item, element))
      .filter(Boolean),
  );

function describe(item, parent) {
  const { name, attributes } = item;
  const value = attributes["w:val"];
  if (GROUPS.has(name)) return describeAll(item);
  if (BORDERS.has(name)) return borders(item);
  if (name in PAIRS) {
    const pair = child(parent, PAIRS[name]);
    if (pair && isOn(pair) === isOn(item) && pair.attributes["w:val"] === value) return [];
  }
  if (name in SWITCHES) return SWITCHES[name][isOn(item) ? 0 : 1];
  switch (name) {
    case "w:rFonts":
      return fonts(attributes);
    case "w:sz":
      return points(value, 2);
    case "w:szCs":
      return say`cs ${points(value, 2)}`;
    case "w:color":
      return say`color ${color(value, attributes, "theme")}`;
    case "w:shd":
      return shade(attributes);
    case "w:u":
      return underline(value);
    case "w:jc":
      return say`align ${word(value === "both" ? "justify" : value)}`;
    case "w:outlineLvl":
      return say`outline level ${Number(value) + 1}`;
    case "w:numPr": {
      const valueOf = (part) => child(item, part)?.attributes["w:val"];
      return say`list ${valueOf("w:numId") ?? ""} level ${Number(valueOf("w:ilvl") ?? 0) + 1}`;
    }
    case "w:spacing":
      return parent.name === "w:rPr" ? say`letter spacing ${points(value, 20)}` : lengths(attributes, SPACING);
    case "w:ind":
      return lengths(attributes, INDENTS);
    case "w:tabs":
      return elementsOf(item).map(tabStop);
    case "w:tblStylePr":
      return say`${word(attributes["w:type"])} [${describeAll(item)}]`;
    default:
      return other(item);
  }
}

function shade(attributes) {
  const pattern = attributes["w:val"];
  const fill = color(attributes["w:fill"], attributes, "themeFill");
  if (pattern === "clear" || pattern === undefined) return say`fill ${fill}`;
  return say`fill ${list([fill, word(pattern), nameOfColor(attributes["w:color"])].filter(Boolean), " ")}`;
}

function underline(kind) {
  if (kind === "none") return say`not underlined`;
  return kind ? say`underline ${word(kind)}` : say`underline`;
}

const tabStop = ({ attributes }) => say`tab ${word(attributes["w:val"])} at ${points(attributes["w:pos"], 20)}`;

export const isOn = ({ attributes }) => !["0", "false", "off"].includes(attributes["w:val"]);

// Lengths are numbers of a part of a point, or have their own unit.
const UNITS = { pt: 1, pc: 12, pi: 12, in: 72, cm: 72 / 2.54, mm: 7.2 / 2.54 };
export const inPoints = (value, parts) => {
  const [, number, unit] = /^(-?\d+(?:\.\d+)?)(pt|pc|pi|in|cm|mm)?$/.exec(value ?? "") ?? [];
  if (number === undefined) return undefined;
  return unit ? Number(number) * UNITS[unit] : Number(number) / parts;
};
export const points = (value, parts) => {
  const size = inPoints(value, parts);
  return size === undefined ? `${value}` : `${round(size)} pt`;
};
const round = (number) => Number(number.toFixed(3));

// The others are numbers.
export const nameOfColor = (value) => (value === "auto" || value === "none" ? word(value) : value);

function color(value = "auto", attributes, theme) {
  const name = attributes[`w:${theme}${theme === "theme" ? "Color" : ""}`];
  if (name === undefined) return nameOfColor(value);
  const [tint, shade] = ["Tint", "Shade"].map((kind) => attributes[`w:${theme}${kind}`]);
  let shown = say`theme ${name}`;
  if (tint !== undefined) shown = say`${shown} tint ${tint}`;
  if (shade !== undefined) shown = say`${shown} shade ${shade}`;
  return say`${nameOfColor(value)} (${shown})`;
}

function fonts(attributes) {
  const found = [];
  let first;
  for (const [slot, show] of Object.entries(FONTS)) {
    // The one of the theme wins if there are both.
    const theme = attributes[slot === "cs" ? "w:cstheme" : `w:${slot}Theme`];
    const name = theme === undefined ? attributes[`w:${slot}`] : say`${theme} (theme)`;
    if (name === undefined || isSame(name, first)) continue;
    first ??= name;
    found.push(show(name));
  }
  return found;
}

export const line = (value, { "w:lineRule": rule = "auto" }) => {
  if (rule === "auto") return say`line ${/^\d+$/.test(value) ? round(Number(value) / 240) : value}`;
  return rule === "exact" ? say`line exactly ${points(value, 20)}` : say`line at least ${points(value, 20)}`;
};
const SPACING = {
  "w:before": (value) => say`space before ${points(value, 20)}`,
  "w:after": (value) => say`space after ${points(value, 20)}`,
  "w:line": line,
  "w:lineRule": () => [],
};
const left = (value) => say`indent left ${points(value, 20)}`;
const right = (value) => say`indent right ${points(value, 20)}`;
const INDENTS = {
  "w:left": left,
  "w:start": left,
  "w:right": right,
  "w:end": right,
  "w:firstLine": (value) => say`first line ${points(value, 20)}`,
  "w:hanging": (value) => say`hanging ${points(value, 20)}`,
};

const lengths = (attributes, known) =>
  Object.entries(attributes).flatMap(([key, value]) => known[key]?.(value, attributes) ?? `${local(key)} ${value}`);

// Sides with the same line go together: "border top+bottom single 0.5 pt auto".
export function borders(element) {
  const sides = new Map();
  for (const { name, attributes } of elementsOf(element)) {
    const kind = attributes["w:val"];
    const width = points(attributes["w:sz"] ?? "0", 8);
    let drawn = say`${word(kind)} ${width} ${color(attributes["w:color"], attributes, "theme")}`;
    if (Number(attributes["w:space"] ?? 0)) drawn = say`${drawn} space ${attributes["w:space"]} pt`;
    if (kind === "nil" || kind === "none") drawn = word("none");
    const id = String(drawn);
    if (!sides.has(id)) sides.set(id, { drawn, names: [] });
    sides.get(id).names.push(word(local(name)));
  }
  return [...sides.values()].map(({ drawn, names }) => say`border ${list(names, "+")} ${drawn}`);
}

export const isDrawn = (border) => !String(border).endsWith(" none");

// The rest, with the names of the file: "tblInd w=0 type=dxa".
function other(item) {
  const attributes = Object.entries(item.attributes);
  const inside = elementsOf(item).map(other).join(", ");
  const only = attributes.length === 1 && attributes[0][0] === "w:val";
  const values = only ? [attributes[0][1]] : attributes.map(([key, value]) => `${local(key)}=${value}`);
  return [local(item.name), ...values, ...(inside ? [`[${inside}]`] : [])].join(" ");
}

const local = (name) => name.slice(name.indexOf(":") + 1);
