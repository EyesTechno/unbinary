import { child, readOfficeTree } from "./office.js";

// The formats that are not in the file, because every program knows them.
const NUMBER_FORMATS = {
  1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  14: "mm-dd-yy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss",
  22: "m/d/yy h:mm", 37: "#,##0_);(#,##0)", 38: "#,##0_);[Red](#,##0)", 39: "#,##0.00_);(#,##0.00)", 40: "#,##0.00_);[Red](#,##0.00)",
  45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@",
};
const FONT_SWITCHES = { "s:b": "bold", "s:i": "italic", "s:strike": "strikethrough" };
const SIDES = ["left", "right", "top", "bottom", "diagonal"];

// What the styles of a workbook say about the cells, which only have a number.
export class Styles {
  #formats = [];
  #fonts = [];
  #fills = [];
  #borders = [];
  #changes = [];
  #numberFormats = new Map(Object.entries(NUMBER_FORMATS));
  #described = [];

  constructor(zip, part) {
    if (!part) return;
    const root = readOfficeTree(zip, part);
    const list = (name) => child(root, `s:${name}`)?.children.filter((item) => item.name) ?? [];
    this.#formats = list("cellXfs");
    this.#fonts = list("fonts");
    this.#fills = list("fills");
    this.#borders = list("borders");
    this.#changes = list("dxfs");
    for (const { attributes } of list("numFmts")) this.#numberFormats.set(attributes.numFmtId, attributes.formatCode ?? "");
  }

  // "date" or "duration" if the number of a cell is one.
  dateKind(style) {
    const code = this.#numberFormats.get(this.#formats[style]?.attributes.numFmtId);
    return code === undefined ? undefined : dateKind(code);
  }

  // Such as "number format 0.00%, bold, fill FFFF00", or "" if there is nothing special.
  describe(style) {
    const [normal] = this.#formats;
    if (!this.#formats[style] || style === 0) return "";
    const font = this.#fontOf(normal);
    this.#described[0] ??= this.#describe(normal, font);
    this.#described[style] ??= this.#describe(this.#formats[style], font);
    return this.#described[style] === this.#described[0] ? "" : this.#described[style];
  }

  // What a conditional format changes. It has its own format or the number of one.
  describeChange(change) {
    const format = typeof change === "number" ? this.#changes[change] : change;
    if (!format) return "";
    const [font, fill, border, number] = ["font", "fill", "border", "numFmt"].map((name) =>
      format.children.find((item) => item.name === `s:${name}` || item.name === `x14:${name}`),
    );
    const code = number ? `number format ${number.attributes.formatCode}` : "";
    return [code, describeFont(font), describeChangedFill(fill), describeBorder(border)].filter(Boolean).join(", ");
  }

  // The format of the cells that do not say anything.
  get normal() {
    return this.#formats[0] ? this.#describe(this.#formats[0]) : "";
  }

  #fontOf({ attributes }) {
    return this.#fonts[attributes.fontId ?? 0];
  }

  #describe(format, normalFont) {
    const { numFmtId = "0", fillId = 0, borderId = 0 } = format.attributes;
    const code = this.#numberFormats.get(numFmtId) ?? (numFmtId === "0" ? "General" : `number ${numFmtId}`);
    return [
      /^general$/i.test(code) ? "" : `number format ${code}`,
      describeFont(this.#fontOf(format), normalFont),
      describeFill(this.#fills[fillId]),
      describeBorder(this.#borders[borderId]),
      describeAlignment(child(format, "s:alignment")),
      isOn(child(format, "s:protection")?.attributes.locked ?? "1") ? "" : "not locked",
      isOn(child(format, "s:protection")?.attributes.hidden ?? "0") ? "formula hidden" : "",
    ]
      .filter(Boolean)
      .join(", ");
  }
}

const isOn = (value) => value !== "0" && value !== "false";
const valueOf = (element, name) => child(element, name)?.attributes.val;

// What a font has that the normal one does not.
function describeFont(font, normal) {
  const found = [];
  const add = (read, show) => {
    const value = read(font);
    if (value !== undefined && value !== read(normal)) found.push(show(value));
  };
  if (!font) return "";
  add((item) => valueOf(item, "s:name"), (name) => `font ${name}`);
  add((item) => valueOf(item, "s:sz"), (size) => `${Number(size)} pt`);
  for (const [name, label] of Object.entries(FONT_SWITCHES)) {
    const read = (item) => child(item, name) !== undefined && isOn(valueOf(item, name));
    add(read, (on) => (on ? label : `not ${label}`));
  }
  const underline = (item) => (child(item, "s:u") ? (valueOf(item, "s:u") ?? "single") : "none");
  add(underline, (kind) => (kind === "none" ? "not underlined" : `underline ${kind}`));
  add((item) => color(child(item, "s:color")), (shown) => `color ${shown}`);
  add((item) => valueOf(item, "s:vertAlign") ?? "baseline", (position) => position);
  return found.join(", ");
}

function describeFill(fill) {
  const pattern = child(fill, "s:patternFill");
  if (child(fill, "s:gradientFill")) {
    const stops = child(fill, "s:gradientFill").children.filter(({ name }) => name === "s:stop");
    return `fill from ${stops.map((stop) => color(child(stop, "s:color"))).join(" to ")}`;
  }
  const kind = pattern?.attributes.patternType ?? "none";
  if (!pattern || kind === "none") return "";
  const front = color(child(pattern, "s:fgColor"));
  return kind === "solid" ? `fill ${front}` : `fill ${kind} ${front} on ${color(child(pattern, "s:bgColor"))}`;
}

// Here the color is the one of the background, and the pattern can be missing.
function describeChangedFill(fill) {
  const pattern = child(fill, "s:patternFill");
  const kind = pattern?.attributes.patternType ?? "solid";
  if (!pattern || kind !== "solid") return describeFill(fill);
  return `fill ${color(child(pattern, "s:bgColor") ?? child(pattern, "s:fgColor"))}`;
}

// Sides with the same line go together: "border top+bottom thin 000000".
function describeBorder(border) {
  const lines = new Map();
  for (const side of SIDES) {
    const line = child(border, `s:${side}`);
    const kind = line?.attributes.style ?? "none";
    if (kind === "none") continue;
    const shown = `${kind} ${color(child(line, "s:color"))}`;
    lines.set(shown, [...(lines.get(shown) ?? []), side]);
  }
  return [...lines].map(([shown, sides]) => `border ${sides.join("+")} ${shown}`).join(", ");
}

function describeAlignment(alignment) {
  const { horizontal = "general", vertical = "bottom", wrapText = "0", ...rest } = alignment?.attributes ?? {};
  return [
    horizontal === "general" ? "" : `align ${horizontal}`,
    vertical === "bottom" ? "" : `align ${vertical} (vertical)`,
    isOn(wrapText) ? "wrap text" : "",
    Number(rest.textRotation ?? 0) ? `rotation ${rest.textRotation}` : "",
    Number(rest.indent ?? 0) ? `indent ${rest.indent}` : "",
    isOn(rest.shrinkToFit ?? "0") ? "shrink to fit" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export function color(element) {
  const { rgb, theme, indexed, tint } = element?.attributes ?? {};
  if (theme !== undefined) return withTint(`theme ${theme}`, tint);
  // The first two digits are the transparency, which Excel does not use.
  if (rgb !== undefined) return withTint(rgb.length === 8 ? rgb.slice(2) : rgb, tint);
  if (indexed !== undefined && Number(indexed) < 64) return withTint(`indexed ${indexed}`, tint);
  return "auto";
}

const withTint = (shown, tint) => (Number(tint ?? 0) ? `${shown} tint ${Number(Number(tint).toFixed(3))}` : shown);

function dateKind(format) {
  // Only the part for positive numbers, without fixed text, colors and languages.
  const code = format.replace(/"[^"]*"|\\.|_.|\*./g, "").split(";")[0];
  if (/\[(h+|m+|s+)\]/i.test(code)) return "duration";
  return /[dmhys]/i.test(code.replace(/\[[^\]]*\]|General/gi, "")) ? "date" : undefined;
}
