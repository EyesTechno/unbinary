import { dateKind, NUMBER_FORMATS } from "./excel-dates.js";
import { child, descendants, readOfficeTree } from "./office.js";
import { isSame, list, say, word } from "./phrase.js";

const FONT_SWITCHES = {
  "s:b": [say`bold`, say`not bold`],
  "s:i": [say`italic`, say`not italic`],
  "s:strike": [say`strikethrough`, say`not strikethrough`],
};
const SIDES = ["left", "right", "top", "bottom", "diagonal"];

// The colors that old versions of Excel had, by their number. The first 8 are there twice.
const FIRST_COLORS = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF";
const PALETTE = `${FIRST_COLORS} ${FIRST_COLORS}
  800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF
  000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99
  3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399
  333333`.split(/\s+/);

// What the styles of a workbook say about the cells, which only have a number.
export class Styles {
  #formats = [];
  #fonts = [];
  #fills = [];
  #borders = [];
  #changes = [];
  // A workbook can have its own.
  #palette = PALETTE;
  #numberFormats = new Map(Object.entries(NUMBER_FORMATS));
  #described = [];
  #known = new Map();

  constructor(zip, part) {
    if (!part) return;
    const root = readOfficeTree(zip, part);
    const own = child(child(root, "s:colors"), "s:indexedColors")?.children.filter(({ name }) => name === "s:rgbColor");
    if (own) this.#palette = own.map(({ attributes }) => attributes.rgb);
    this.nameColors(root);
    const items = (name) => child(root, `s:${name}`)?.children.filter((item) => item.name) ?? [];
    this.#formats = items("cellXfs");
    this.#fonts = items("fonts");
    this.#fills = items("fills");
    this.#borders = items("borders");
    this.#changes = items("dxfs");
    // Without a code, it is as if the cell had no format of its own.
    for (const { attributes } of items("numFmts"))
      this.#numberFormats.set(attributes.numFmtId, attributes.formatCode || "General");
  }

  // Puts the colors inside an element in the place of their numbers, because LibreOffice saves the same ones without
  // them.
  nameColors(element) {
    for (const { attributes } of descendants(element)) {
      if (attributes.indexed !== undefined) attributes.rgb ??= this.#palette[Number(attributes.indexed)];
    }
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
    this.#described[style] ??= this.#once(this.#describe(this.#formats[style], font));
    return isSame(this.#described[style], this.#described[0]) ? "" : this.#described[style];
  }

  // Two styles can say the same, and then their cells go together.
  #once(text) {
    const id = String(text);
    if (!this.#known.has(id)) this.#known.set(id, text);
    return this.#known.get(id);
  }

  // What a conditional format changes. It has its own format or the number of one.
  describeChange(change) {
    const format = typeof change === "number" ? this.#changes[change] : change;
    if (!format) return "";
    const [font, fill, border, number] = ["font", "fill", "border", "numFmt"].map((name) =>
      format.children.find((item) => item.name === `s:${name}` || item.name === `x14:${name}`),
    );
    const code = number?.attributes.formatCode;
    return joined([
      code ? say`number format ${showCode(code)}` : "",
      describeFont(font),
      describeChangedFill(fill),
      describeBorder(border),
    ]);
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
    const known = this.#numberFormats.get(numFmtId) ?? (numFmtId === "0" ? "General" : undefined);
    const code = known === undefined ? say`number ${numFmtId}` : showCode(known);
    return joined([
      /^general$/i.test(code) ? "" : say`number format ${code}`,
      describeFont(this.#fontOf(format), normalFont),
      describeFill(this.#fills[fillId]),
      describeBorder(this.#borders[borderId]),
      describeAlignment(child(format, "s:alignment")),
      isOn(child(format, "s:protection")?.attributes.locked ?? "1") ? "" : say`not locked`,
      isOn(child(format, "s:protection")?.attributes.hidden ?? "0") ? say`formula hidden` : "",
    ]);
  }
}

// A letter that is there as it is can be "-" or \-, and LibreOffice changes the first one for the second. What goes
// after a \, a _ or a * is not the start of a text.
const showCode = (code) =>
  code.replace(/[\\_*].|"([^"]*)"/gsu, (all, text) => (text && [...text].length === 1 ? `\\${text}` : all));

const joined = (texts) => list(texts.filter(Boolean));
const isOn = (value) => value !== "0" && value !== "false";
const valueOf = (element, name) => child(element, name)?.attributes.val;

// What a font has that the normal one does not.
function describeFont(font, normal) {
  const found = [];
  const add = (read, show) => {
    const value = read(font);
    if (value !== undefined && !isSame(value, read(normal))) found.push(show(value));
  };
  if (!font) return "";
  add(
    (item) => valueOf(item, "s:name"),
    (name) => say`font ${name}`,
  );
  add(
    (item) => valueOf(item, "s:sz"),
    (size) => `${Number(size)} pt`,
  );
  for (const [name, [yes, no]] of Object.entries(FONT_SWITCHES)) {
    const read = (item) => child(item, name) !== undefined && isOn(valueOf(item, name));
    add(read, (on) => (on ? yes : no));
  }
  const underline = (item) => (child(item, "s:u") ? (valueOf(item, "s:u") ?? "single") : "none");
  add(underline, (kind) => (kind === "none" ? say`not underlined` : say`underline ${word(kind)}`));
  add(
    (item) => color(child(item, "s:color")),
    (shown) => say`color ${shown}`,
  );
  add(
    (item) => valueOf(item, "s:vertAlign") ?? "baseline",
    (position) => word(position),
  );
  return list(found);
}

function describeFill(fill) {
  const pattern = child(fill, "s:patternFill");
  if (child(fill, "s:gradientFill")) {
    const stops = child(fill, "s:gradientFill").children.filter(({ name }) => name === "s:stop");
    return say`fill from ${list(
      stops.map((stop) => color(child(stop, "s:color"))),
      say` to `,
    )}`;
  }
  const kind = pattern?.attributes.patternType ?? "none";
  if (!pattern || kind === "none") return "";
  const front = color(child(pattern, "s:fgColor"));
  return kind === "solid"
    ? say`fill ${front}`
    : say`fill ${word(kind)} ${front} on ${color(child(pattern, "s:bgColor"))}`;
}

// Here the color is the one of the background, and the pattern can be missing.
function describeChangedFill(fill) {
  const pattern = child(fill, "s:patternFill");
  const kind = pattern?.attributes.patternType ?? "solid";
  if (!pattern || kind !== "solid") return describeFill(fill);
  return say`fill ${color(child(pattern, "s:bgColor") ?? child(pattern, "s:fgColor"))}`;
}

// Sides with the same line go together: "border top+bottom thin 000000".
function describeBorder(border) {
  const lines = new Map();
  for (const side of SIDES) {
    const line = child(border, `s:${side}`);
    const kind = line?.attributes.style ?? "none";
    if (kind === "none") continue;
    const shown = say`${word(kind)} ${color(child(line, "s:color"))}`;
    const id = String(shown);
    if (!lines.has(id)) lines.set(id, { shown, sides: [] });
    lines.get(id).sides.push(word(side));
  }
  return list([...lines.values()].map(({ shown, sides }) => say`border ${list(sides, "+")} ${shown}`));
}

function describeAlignment(alignment) {
  const { horizontal = "general", vertical = "bottom", wrapText = "0", ...rest } = alignment?.attributes ?? {};
  return joined([
    horizontal === "general" ? "" : say`align ${word(horizontal)}`,
    vertical === "bottom" ? "" : say`align ${word(vertical)} (vertical)`,
    isOn(wrapText) ? say`wrap text` : "",
    Number(rest.textRotation ?? 0) ? say`rotation ${rest.textRotation}` : "",
    Number(rest.indent ?? 0) ? say`indent ${rest.indent}` : "",
    isOn(rest.shrinkToFit ?? "0") ? say`shrink to fit` : "",
  ]);
}

export function color(element) {
  const { rgb, theme, tint } = element?.attributes ?? {};
  if (theme !== undefined) return withTint(say`theme ${theme}`, tint);
  // The first two digits are the transparency, which Excel does not use.
  if (rgb !== undefined) return withTint(rgb.length === 8 ? rgb.slice(2) : rgb, tint);
  return word("auto");
}

const withTint = (shown, tint) => (Number(tint ?? 0) ? say`${shown} tint ${Number(Number(tint).toFixed(3))}` : shown);
