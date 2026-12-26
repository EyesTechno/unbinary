import { compare, cutByFont, Formatting, LARGEST_WITH_FORMATS, onOff, TOO_LARGE } from "./formatting.js";
import { child, contents, isTrue, readOfficeTree, relationships } from "./office.js";
import { say, word } from "./phrase.js";

const PARAGRAPH = {
  table: [],
  cell: [],
  shape: [],
  align: [["align"], ({ align }) => say`align ${word(align)}`],
  rtl: [["rtl"], ({ rtl }) => (rtl ? say`right to left` : say`left to right`)],
  bullet: [["bullet"], ({ bullet }) => (bullet === "none" ? say`no bullet` : bullet)],
  left: [["left"], ({ left }) => say`indent left ${left}`],
  right: [["right"], ({ right }) => say`indent right ${right}`],
  first: [["first"], ({ first }) => first],
  before: [["before"], ({ before }) => say`space before ${before}`],
  after: [["after"], ({ after }) => say`space after ${after}`],
  line: [["line"], ({ line }) => say`line ${line}`],
};
const TEXT = {
  font: [["latin"], ({ latin }) => say`font ${latin}`],
  eastAsia: [["ea"], ({ ea }) => say`eastAsia font ${ea}`],
  size: [["size"], ({ size }) => size],
  bold: onOff("bold", say`bold`, say`not bold`),
  italic: onOff("italic", say`italic`, say`not italic`),
  underline: [
    ["underline"],
    ({ underline }) => (underline === "none" ? say`not underlined` : say`underline ${word(underline)}`),
  ],
  strike: [["strike"], ({ strike }) => (strike === "none" ? say`not strikethrough` : strike)],
  script: [["script"], ({ script }) => (script === "none" ? say`not superscript or subscript` : script)],
  color: [["color"], ({ color }) => say`color ${color}`],
  highlight: [["highlight"], ({ highlight }) => say`highlight ${highlight === "none" ? word("none") : highlight}`],
  caps: [["caps"], ({ caps }) => (caps === "none" ? say`not all caps or small caps` : caps)],
  spacing: [["spacing"], ({ spacing }) => say`letter spacing ${spacing}`],
};
const DEFAULTS = {
  align: "left",
  rtl: false,
  bullet: "none",
  left: "0 pt",
  right: "0 pt",
  first: say`first line 0 pt`,
  before: "0 pt",
  after: "0 pt",
  line: "1",
  latin: "+mn-lt",
  ea: "+mn-ea",
  size: "18 pt",
  bold: false,
  italic: false,
  underline: "none",
  strike: "none",
  script: "none",
  color: "tx1",
  highlight: "none",
  caps: "none",
  spacing: "0 pt",
};
const ALIGN = {
  l: "left",
  ctr: "center",
  r: "right",
  just: "justify",
  justLow: "justify low",
  dist: "distribute",
  thaiDist: "thai distribute",
};
const UNDERLINES = { sng: "single", dbl: "double" };
const STRIKES = { noStrike: "none", sngStrike: say`strikethrough`, dblStrike: say`double strikethrough` };
const CAPS = { none: "none", all: say`all caps`, small: say`small caps` };

const SKIP = new Set(["a:pPr", "a:rPr", "a:endParaRPr", "a:tcPr", "a:tblPr"]);
// PowerPoint fills these in.
const FILLED_IN = new Set(["dt", "ftr", "sldNum", "hdr"]);
const TITLES = new Set(["title", "ctrTitle"]);
// The style of a table says these for some of its cells.
const OF_TABLES = new Set(["color", "bold", "italic", "latin", "ea"]);

// The formats of the text in slides that do not come from the layout, the master or the theme.
export class SlideFormats {
  #zip;
  #bytes = 0;
  #defaults;
  #layouts = new Map();
  #found = new Formatting({ paragraph: Object.keys(PARAGRAPH), text: Object.keys(TEXT), everywhere: [] });
  #size;
  #backgrounds = [];

  constructor(zip, presentation) {
    this.#zip = zip;
    this.#defaults = child(presentation, "p:defaultTextStyle");
    const { cx, cy } = child(presentation, "p:sldSz")?.attributes ?? {};
    if (cx && cy) this.#size = say`Size of the slides: ${centimeters(cx)} × ${centimeters(cy)} cm`;
  }

  // `title` is the one of the section with its formats.
  read(part, slide, links, title) {
    this.#bytes += this.#zip.read(part).length;
    if (this.#bytes > LARGEST_WITH_FORMATS) {
      this.#found = undefined;
      return;
    }
    const layout = this.#layout(links.find(({ type }) => type === "slideLayout")?.part);
    const content = child(slide, "p:cSld");
    const background = fillOf(child(child(content, "p:bg"), "p:bgPr"));
    this.#backgrounds.push(background && say`Background: fill ${background}`);
    const tree = child(content, "p:spTree");
    if (tree) this.#shapes(tree, layout);
    this.#found.end(title);
  }

  // The sections to show, as { title, lines }.
  sections() {
    if (!this.#found) return [{ title: "Formats", lines: [TOO_LARGE] }];
    const [usual, ...slides] = this.#found.sections();
    const withFirst = (first, lines) => (first ? [first, ...lines] : lines);
    const all = [{ title: "Formats", lines: withFirst(this.#size, usual.lines) }];
    for (const [index, { title, lines }] of slides.entries()) {
      all.push({ title, lines: withFirst(this.#backgrounds[index], lines) });
    }
    return all;
  }

  #shapes(element, layout) {
    for (const item of contents(element, SKIP)) {
      if (item.name === "p:sp") this.#shape(item, layout);
      else if (item.name === "a:tbl") this.#table(item, layout);
      else this.#shapes(item, layout);
    }
  }

  #shape(shape, layout) {
    const holder = placeholderOf(shape);
    const body = child(shape, "p:txBody");
    if (!body || FILLED_IN.has(holder?.type)) return;
    const color = colorOf(child(child(shape, "p:style"), "a:fontRef"));
    const fill = fillOf(child(shape, "p:spPr"));
    this.#paragraphs(body, {
      ...this.#placeOf(holder, layout),
      layout,
      base: color ? { color } : {},
      own: fill ? { shape: say`shape fill ${fill}` } : {},
    });
  }

  // Which text of the slides it is, and the styles that it takes, where the last ones win.
  #placeOf(holder, layout) {
    if (!holder) return { group: say`text boxes`, styles: [layout.others, this.#defaults] };
    const isTitle = TITLES.has(holder.type);
    return {
      group: isTitle ? say`titles` : say`the text of slides`,
      styles: [
        this.#defaults,
        isTitle ? layout.titles : layout.texts,
        ...holdersFor(layout.master, holder, true),
        ...holdersFor(layout.shapes, holder),
      ],
    };
  }

  #table(table, layout) {
    for (const row of table.children) {
      if (row.name !== "a:tr") continue;
      for (const cell of row.children) {
        const body = cell.name === "a:tc" && child(cell, "a:txBody");
        if (!body) continue;
        const fill = fillOf(child(cell, "a:tcPr"));
        this.#paragraphs(body, {
          styles: [layout.others, this.#defaults],
          layout,
          base: {},
          group: say`tables`,
          own: fill ? { cell: say`cell fill ${fill}` } : {},
          varies: OF_TABLES,
        });
      }
    }
  }

  #paragraphs(body, { styles, layout, base, group, own, varies }) {
    const direct = child(body, "a:lstStyle");
    for (const paragraph of body.children) {
      if (paragraph.name !== "a:p") continue;
      const properties = child(paragraph, "a:pPr");
      const level = Math.min(8, Number(properties?.attributes.lvl) || 0);
      const inherited = { ...DEFAULTS };
      for (const style of styles) Object.assign(inherited, levelOf(style, level));
      Object.assign(inherited, base);
      // The formats for all the text of this shape, and the ones of the paragraph.
      const shared = levelOf(direct, level);
      const facts = { ...shared, ...readParagraph(properties) };
      const { own: found, says } = this.#compare(PARAGRAPH, inherited, facts, layout);
      const pieces = this.#pieces(paragraph, inherited, shared, layout, varies);
      this.#found.add({ group, own: { ...own, ...found }, style: (key) => says[key], pieces });
    }
  }

  #pieces(paragraph, inherited, shared, layout, varies) {
    const formats = new Map();
    const pieces = [];
    for (const { text, element } of runsOf(paragraph)) {
      const facts = { ...shared, ...readText(element) };
      const id = JSON.stringify(facts);
      if (!formats.has(id)) {
        const { own, says } = this.#compare(TEXT, inherited, facts, layout, varies);
        formats.set(id, { own, style: (key) => says[key] });
      }
      const format = formats.get(id);
      for (const piece of cutByFont(text, true)) pieces.push({ text: piece.text, skip: piece.skip, format });
    }
    return pieces;
  }

  #compare(kinds, base, direct, { fonts }, varies) {
    const named = (facts) => {
      const changed = { ...facts };
      for (const key of ["latin", "ea"]) if (facts[key] !== undefined) changed[key] = fonts[facts[key]] ?? facts[key];
      return changed;
    };
    const [before, after] = [named(base), named(direct)];
    return compare(kinds, before, { ...before, ...after }, after, varies);
  }

  // What a slide takes from its layout and its master.
  #layout(part) {
    if (!this.#layouts.has(part)) this.#layouts.set(part, this.#readLayout(part));
    return this.#layouts.get(part);
  }

  #readLayout(part) {
    const zip = this.#zip;
    const read = (name) => (name && zip.has(name) ? readOfficeTree(zip, name) : undefined);
    const linked = (from, type) => from && relationships(zip, from).find((link) => link.type === type)?.part;
    const masterPart = linked(part, "slideMaster");
    const master = read(masterPart);
    const styles = child(master, "p:txStyles");
    return {
      titles: child(styles, "p:titleStyle"),
      texts: child(styles, "p:bodyStyle"),
      others: child(styles, "p:otherStyle"),
      shapes: holdersIn(read(part)),
      master: holdersIn(master),
      fonts: readFonts(read(linked(masterPart, "theme"))),
    };
  }
}

const placeholderOf = ({ children }) => {
  const properties = children.find(({ name }) => /^p:nv\w+Pr$/.test(name));
  const found = child(child(properties, "p:nvPr"), "p:ph")?.attributes;
  return found && { type: found.type ?? "obj", index: found.idx ?? "0" };
};

// The places for text of a layout or a master, with the style of each.
function holdersIn(root) {
  const found = [];
  for (const shape of child(child(root, "p:cSld"), "p:spTree")?.children ?? []) {
    const holder = shape.name === "p:sp" && placeholderOf(shape);
    if (holder) found.push({ ...holder, style: child(child(shape, "p:txBody"), "a:lstStyle") });
  }
  return found;
}

// In a master there is one for titles and one for the rest.
function holdersFor(holders, { type, index }, isMaster = false) {
  const ofSameKind = holders.filter((holder) => TITLES.has(holder.type) === TITLES.has(type));
  const found = isMaster
    ? ofSameKind.find((holder) => !FILLED_IN.has(holder.type))
    : (ofSameKind.find((holder) => holder.index === index) ?? holders.find((holder) => holder.type === type));
  return found ? [found.style] : [];
}

function readFonts(theme) {
  const scheme = child(child(theme, "a:themeElements"), "a:fontScheme");
  const fonts = {};
  for (const [name, short] of [
    ["a:majorFont", "+mj"],
    ["a:minorFont", "+mn"],
  ]) {
    fonts[`${short}-lt`] = child(child(scheme, name), "a:latin")?.attributes.typeface || undefined;
    fonts[`${short}-ea`] = child(child(scheme, name), "a:ea")?.attributes.typeface || undefined;
  }
  return fonts;
}

// What a list of styles says for a level.
function levelOf(style, level) {
  const facts = {};
  for (const name of ["a:defPPr", `a:lvl${level + 1}pPr`]) {
    const found = child(style, name);
    if (found) Object.assign(facts, readParagraph(found), readText(child(found, "a:defRPr")));
  }
  return facts;
}

function* runsOf(element) {
  for (const item of contents(element, SKIP)) {
    const type = item.attributes.type ?? "";
    const own = child(item, "a:rPr");
    const isFilledIn = item.name === "a:fld" && /^(slidenum|datetime)/.test(type);
    if (isFilledIn) yield { text: type === "slidenum" ? "[slide number]" : "[date]", element: own };
    else if (item.name === "a:br") yield { text: " ", element: own };
    else if (item.name === "a:r" || item.name === "a:fld") {
      yield { text: child(item, "a:t")?.children.join("") ?? "", element: own };
    }
  }
}

const number = (value, parts) => (/^-?\d+$/.test(value) ? `${Number((Number(value) / parts).toFixed(2))} pt` : value);
const centimeters = (value) => Number((Number(value) / 360_000).toFixed(2));

function readParagraph(element) {
  const facts = {};
  if (!element) return facts;
  const { algn, marL, marR, indent, rtl } = element.attributes;
  if (algn !== undefined) facts.align = ALIGN[algn] ?? algn;
  if (rtl !== undefined) facts.rtl = isTrue(rtl);
  if (marL !== undefined) facts.left = number(marL, 12_700);
  if (marR !== undefined) facts.right = number(marR, 12_700);
  if (indent?.startsWith("-")) facts.first = say`hanging ${number(indent.slice(1), 12_700)}`;
  else if (indent !== undefined) facts.first = say`first line ${number(indent, 12_700)}`;
  Object.assign(facts, readSpacing(element));
  if (child(element, "a:buNone")) facts.bullet = "none";
  const sign = child(element, "a:buChar")?.attributes.char;
  if (sign !== undefined) facts.bullet = say`bullet ${sign}`;
  const numbers = child(element, "a:buAutoNum")?.attributes.type;
  if (numbers !== undefined) facts.bullet = say`numbers ${numbers}`;
  if (child(element, "a:buBlip")) facts.bullet = say`bullet with an image`;
  return facts;
}

// The space before, after and between the lines, in points or as a part of the size of the letters.
function readSpacing(element) {
  const facts = {};
  for (const [name, fact] of [
    ["a:spcBef", "before"],
    ["a:spcAft", "after"],
  ]) {
    const { points, part } = spaceOf(child(element, name));
    if (points !== undefined) facts[fact] = number(points, 100);
    else if (part !== undefined) facts[fact] = share(part) === 0 ? "0 pt" : `${share(part)}%`;
  }
  const { points, part } = spaceOf(child(element, "a:lnSpc"));
  if (points !== undefined) facts.line = say`exactly ${number(points, 100)}`;
  else if (part !== undefined) facts.line = `${share(part) / 100}`;
  return facts;
}

const spaceOf = (element) => ({
  points: child(element, "a:spcPts")?.attributes.val,
  part: child(element, "a:spcPct")?.attributes.val,
});

// Parts of 100, which are written as "90%" or as 90000.
const share = (value) => Number((value.endsWith("%") ? Number(value.slice(0, -1)) : Number(value) / 1000).toFixed(2));

function readText(element) {
  const facts = {};
  if (!element) return facts;
  const { sz, b, i, u, strike, cap, baseline, spc } = element.attributes;
  if (sz !== undefined) facts.size = number(sz, 100);
  if (b !== undefined) facts.bold = isTrue(b);
  if (i !== undefined) facts.italic = isTrue(i);
  if (u !== undefined) facts.underline = UNDERLINES[u] ?? u;
  if (strike !== undefined) facts.strike = STRIKES[strike] ?? strike;
  if (cap !== undefined) facts.caps = CAPS[cap] ?? cap;
  if (baseline !== undefined) facts.script = scriptOf(share(baseline));
  if (spc !== undefined) facts.spacing = number(spc, 100);
  const color = fillOf(element);
  if (color) facts.color = color;
  const highlight = colorOf(child(element, "a:highlight"));
  if (highlight) facts.highlight = highlight;
  for (const [name, fact] of [
    ["a:latin", "latin"],
    ["a:ea", "ea"],
  ]) {
    const font = child(element, name)?.attributes.typeface;
    if (font) facts[fact] = font;
  }
  return facts;
}

// How high the letters are.
function scriptOf(raised) {
  if (raised === 0) return "none";
  return raised > 0 ? say`superscript` : say`subscript`;
}

// The color or the kind of what fills a text, a shape or a cell. Nothing if it does not say or it is empty.
function fillOf(element) {
  if (child(element, "a:gradFill")) return say`gradient`;
  if (child(element, "a:pattFill")) return say`pattern`;
  if (child(element, "a:blipFill")) return say`image`;
  return colorOf(child(element, "a:solidFill"));
}

// "FF0000", or the name of the one of the theme and how it changes: "accent1 lumMod 75%".
function colorOf(element) {
  const color = element?.children.find(({ name }) => /^a:\w+Clr$/.test(name));
  if (!color) return undefined;
  const { val, lastClr } = color.attributes;
  const named = lastClr ?? val ?? Object.values(color.attributes).join(" ");
  const own = color.name === "a:srgbClr" ? val?.toUpperCase() : named;
  const changes = color.children
    .filter(({ name }) => name)
    .map(({ name, attributes }) => {
      const amount = attributes.val === undefined ? "" : ` ${share(attributes.val)}%`;
      return ` ${name.slice(2)}${amount}`;
    });
  return `${own}${changes.join("")}`;
}
