import { child } from "./office.js";

// What only changes the menus of Word, or changes on its own.
const SKIP = new Set(
  ["name", "aliases", "basedOn", "next", "link", "autoRedefine", "hidden", "uiPriority", "semiHidden", "unhideWhenUsed"]
    .concat("qFormat", "locked", "personal", "personalCompose", "personalReply", "rsid")
    .map((name) => `w:${name}`),
);
const GROUPS = new Set(["w:rPr", "w:pPr", "w:tblPr", "w:trPr", "w:tcPr", "w:rPrDefault", "w:pPrDefault"]);
const BORDERS = new Set(["w:pBdr", "w:tblBorders", "w:tcBorders"]);
const SWITCHES = {
  "w:b": "bold",
  "w:bCs": "cs bold",
  "w:caps": "all caps",
  "w:contextualSpacing": "no space between paragraphs of this style",
  "w:dstrike": "double strikethrough",
  "w:i": "italic",
  "w:iCs": "cs italic",
  "w:keepLines": "keep lines together",
  "w:keepNext": "keep with next",
  "w:pageBreakBefore": "page break before",
  "w:smallCaps": "small caps",
  "w:strike": "strikethrough",
  "w:vanish": "hidden",
  "w:widowControl": "widow control",
};
// The same setting for scripts such as Arabic. Word writes both, so one is enough if they are equal.
const PAIRS = { "w:bCs": "w:b", "w:iCs": "w:i", "w:szCs": "w:sz" };
const FONTS = { ascii: "", hAnsi: "hAnsi ", eastAsia: "eastAsia ", cs: "cs " };

// One line for each style, by name: "Title (paragraph, based on Normal): font Arial, 20 pt, bold".
export function styleLines(root) {
  const styles = root.children.filter(({ name }) => name === "w:style");
  const nameOf = (style) => child(style, "w:name")?.attributes["w:val"] ?? style.attributes["w:styleId"] ?? "";
  const names = new Map(styles.map((style) => [style.attributes["w:styleId"], nameOf(style)]));

  const lines = styles.map((style) => {
    const base = child(style, "w:basedOn")?.attributes["w:val"];
    const type = style.attributes["w:type"] ?? "paragraph";
    const label = `${nameOf(style)} (${type}${base === undefined ? "" : `, based on ${names.get(base) ?? base}`})`;
    return withSettings(label, style);
  });
  lines.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const defaults = child(root, "w:docDefaults");
  return defaults ? [withSettings("Defaults", defaults), ...lines] : lines;
}

function withSettings(label, element) {
  const settings = describeAll(element);
  return settings ? `${label}: ${settings}` : label;
}

const elementsOf = ({ children }) => children.filter(({ name }) => name && !SKIP.has(name));

const describeAll = (element) =>
  elementsOf(element)
    .flatMap((item) => describe(item, element))
    .filter(Boolean)
    .join(", ");

function describe(item, parent) {
  const { name, attributes } = item;
  const value = attributes["w:val"];
  if (GROUPS.has(name)) return describeAll(item);
  if (BORDERS.has(name)) return borders(item);
  if (name in PAIRS) {
    const pair = child(parent, PAIRS[name]);
    if (pair && isOn(pair) === isOn(item) && pair.attributes["w:val"] === value) return [];
  }
  if (name in SWITCHES) return isOn(item) ? SWITCHES[name] : `not ${SWITCHES[name]}`;
  switch (name) {
    case "w:rFonts":
      return fonts(attributes);
    case "w:sz":
      return points(value, 2);
    case "w:szCs":
      return `cs ${points(value, 2)}`;
    case "w:color":
      return `color ${color(value, attributes, "theme")}`;
    case "w:shd": {
      const pattern = value === "clear" || value === undefined ? "" : ` ${value} ${attributes["w:color"] ?? ""}`.trimEnd();
      return `fill ${color(attributes["w:fill"], attributes, "themeFill")}${pattern}`;
    }
    case "w:u":
      return value === "none" ? "not underlined" : `underline ${value ?? ""}`.trimEnd();
    case "w:jc":
      return `align ${value === "both" ? "justify" : value}`;
    case "w:outlineLvl":
      return `outline level ${Number(value) + 1}`;
    case "w:numPr": {
      const level = Number(child(item, "w:ilvl")?.attributes["w:val"] ?? 0) + 1;
      return `list ${child(item, "w:numId")?.attributes["w:val"] ?? ""} level ${level}`;
    }
    case "w:spacing":
      return parent.name === "w:rPr" ? `letter spacing ${points(value, 20)}` : lengths(attributes, SPACING);
    case "w:ind":
      return lengths(attributes, INDENTS);
    case "w:tabs":
      return elementsOf(item).map((tab) => `tab ${tab.attributes["w:val"]} at ${points(tab.attributes["w:pos"], 20)}`);
    case "w:tblStylePr":
      return `${attributes["w:type"]} [${describeAll(item)}]`;
    default:
      return other(item);
  }
}

export const isOn = ({ attributes }) => !["0", "false", "off"].includes(attributes["w:val"]);

// Lengths are numbers of a part of a point, or have their own unit.
const UNITS = { pt: 1, pc: 12, pi: 12, in: 72, cm: 72 / 2.54, mm: 7.2 / 2.54 };
export const inPoints = (value, parts) => {
  const [, number, unit] = /^(-?\d+(?:\.\d+)?)(pt|pc|pi|in|cm|mm)?$/.exec(value ?? "") ?? [];
  return number === undefined ? undefined : unit ? Number(number) * UNITS[unit] : Number(number) / parts;
};
export const points = (value, parts) => {
  const size = inPoints(value, parts);
  return size === undefined ? `${value}` : `${round(size)} pt`;
};
const round = (number) => Number(number.toFixed(3));

function color(value = "auto", attributes, theme) {
  const name = attributes[`w:${theme}${theme === "theme" ? "Color" : ""}`];
  if (name === undefined) return value;
  const change = ["Tint", "Shade"].map((kind) => [kind.toLowerCase(), attributes[`w:${theme}${kind}`]]);
  const changes = change.filter(([, amount]) => amount !== undefined).map((pair) => ` ${pair.join(" ")}`);
  return `${value} (theme ${name}${changes.join("")})`;
}

function fonts(attributes) {
  const found = [];
  let first;
  for (const [slot, label] of Object.entries(FONTS)) {
    // The one of the theme wins if there are both.
    const theme = attributes[slot === "cs" ? "w:cstheme" : `w:${slot}Theme`];
    const name = theme === undefined ? attributes[`w:${slot}`] : `${theme} (theme)`;
    if (name === undefined || name === first) continue;
    first ??= name;
    found.push(`${label}font ${name}`);
  }
  return found;
}

export const line = (value, { "w:lineRule": rule = "auto" }) => {
  if (rule === "auto") return `line ${/^\d+$/.test(value) ? round(Number(value) / 240) : value}`;
  return `line ${rule === "exact" ? "exactly" : "at least"} ${points(value, 20)}`;
};
const length = (label) => (value) => `${label} ${points(value, 20)}`;
const SPACING = { "w:before": length("space before"), "w:after": length("space after"), "w:line": line, "w:lineRule": () => [] };
const INDENTS = {
  "w:left": length("indent left"),
  "w:start": length("indent left"),
  "w:right": length("indent right"),
  "w:end": length("indent right"),
  "w:firstLine": length("first line"),
  "w:hanging": length("hanging"),
};

const lengths = (attributes, known) =>
  Object.entries(attributes).flatMap(([key, value]) => known[key]?.(value, attributes) ?? `${local(key)} ${value}`);

// Sides with the same line go together: "border top+bottom single 0.5 pt auto".
export function borders(element) {
  const sides = new Map();
  for (const { name, attributes } of elementsOf(element)) {
    const kind = attributes["w:val"];
    const space = Number(attributes["w:space"] ?? 0) ? ` space ${attributes["w:space"]} pt` : "";
    const drawn = `${kind} ${points(attributes["w:sz"] ?? "0", 8)} ${color(attributes["w:color"], attributes, "theme")}${space}`;
    const text = kind === "nil" || kind === "none" ? "none" : drawn;
    sides.set(text, [...(sides.get(text) ?? []), local(name)]);
  }
  return [...sides].map(([text, names]) => `border ${names.join("+")} ${text}`);
}

// The rest, with the names of the file: "tblInd w=0 type=dxa".
function other(item) {
  const attributes = Object.entries(item.attributes);
  const inside = elementsOf(item).map(other).join(", ");
  const only = attributes.length === 1 && attributes[0][0] === "w:val";
  const values = only ? [attributes[0][1]] : attributes.map(([key, value]) => `${local(key)}=${value}`);
  return [local(item.name), ...values, ...(inside ? [`[${inside}]`] : [])].join(" ");
}

const local = (name) => name.slice(name.indexOf(":") + 1);
