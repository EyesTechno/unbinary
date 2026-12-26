import { compare, cutByFont, Formatting, LARGEST_WITH_FORMATS, TOO_LARGE } from "./formatting.js";
import { child, contents, readOfficeTree, relationships } from "./office.js";
import { say, word } from "./phrase.js";

const onOff = (name, on, off) => [[name], (all) => (all[name] ? on : off)];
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
  underline: [["underline"], ({ underline }) => (underline === "none" ? say`not underlined` : say`underline ${word(underline)}`)],
  strike: [["strike"], ({ strike }) => (strike === "none" ? say`not strikethrough` : strike)],
  script: [["script"], ({ script }) => (script === "none" ? say`not superscript or subscript` : script)],
  color: [["color"], ({ color }) => say`color ${color}`],
  highlight: [["highlight"], ({ highlight }) => say`highlight ${highlight === "none" ? word("none") : highlight}`],
  caps: [["caps"], ({ caps }) => (caps === "none" ? say`not all caps or small caps` : caps)],
  spacing: [["spacing"], ({ spacing }) => say`letter spacing ${spacing}`],
};
const DEFAULTS = {
  align: "left", rtl: false, bullet: "none", left: "0 pt", right: "0 pt", first: say`first line 0 pt`, before: "0 pt", after: "0 pt", line: "1",
  latin: "+mn-lt", ea: "+mn-ea", size: "18 pt", bold: false, italic: false, underline: "none", strike: "none", script: "none", color: "tx1",
  highlight: "none", caps: "none", spacing: "0 pt",
};
const ALIGN = { l: "left", ctr: "center", r: "right", just: "justify", justLow: "justify low", dist: "distribute", thaiDist: "thai distribute" };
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
    const all = [{ title: "Formats", lines: [...(this.#size ? [this.#size] : []), ...usual.lines] }];
    for (const [index, { title, lines }] of slides.entries()) all.push({ title, lines: [this.#backgrounds[index] ?? [], lines].flat() });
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
    const isTitle = TITLES.has(holder?.type);
    const styles = holder
      ? [this.#defaults, isTitle ? layout.titles : layout.texts, ...holdersFor(layout.master, holder, true), ...holdersFor(layout.shapes, holder)]
      : [layout.others, this.#defaults];
    const color = colorOf(child(child(shape, "p:style"), "a:fontRef"));
    const fill = fillOf(child(shape, "p:spPr"));
    this.#paragraphs(body, {
      styles,
      layout,
      base: color ? { color } : {},
      group: isTitle ? say`titles` : holder ? say`the text of slides` : say`text boxes`,
      own: fill ? { shape: say`shape fill ${fill}` } : {},
    });
  }

  #table(table, layout) {
    for (const row of table.children) {
      if (row.name !== "a:tr") continue;
      for (const cell of row.children) {
        const body = cell.name === "a:tc" && child(cell, "a:txBody");
        const fill = body && fillOf(child(cell, "a:tcPr"));
        const own = fill ? { cell: say`cell fill ${fill}` } : {};
        if (body) this.#paragraphs(body, { styles: [layout.others, this.#defaults], layout, base: {}, group: say`tables`, own, varies: OF_TABLES });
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
      const { own: found, says } = this.#compare(PARAGRAPH, inherited, { ...shared, ...readParagraph(properties) }, layout);
      const formats = new Map();
      const pieces = [];
      for (const { text, element } of runsOf(paragraph)) {
        const facts = { ...shared, ...readText(element) };
        const id = JSON.stringify(facts);
        if (!formats.has(id)) {
          const compared = this.#compare(TEXT, inherited, facts, layout, varies);
          formats.set(id, { own: compared.own, style: (key) => compared.says[key] });
        }
        for (const { text: part, skip } of cutByFont(text, true)) pieces.push({ text: part, skip, format: formats.get(id) });
      }
      this.#found.add({ group, own: { ...own, ...found }, style: (key) => says[key], pieces });
    }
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
  const kind = (name) => (TITLES.has(name) ? "title" : "body");
  const found = isMaster
    ? holders.find((holder) => !FILLED_IN.has(holder.type) && kind(holder.type) === kind(type))
    : (holders.find((holder) => holder.index === index && kind(holder.type) === kind(type)) ?? holders.find((holder) => holder.type === type));
  return found ? [found.style] : [];
}

function readFonts(theme) {
  const scheme = child(child(theme, "a:themeElements"), "a:fontScheme");
  const fonts = {};
  for (const [name, short] of [["a:majorFont", "+mj"], ["a:minorFont", "+mn"]]) {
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
    if (item.name === "a:r") yield { text: child(item, "a:t")?.children.join("") ?? "", element: own };
    else if (item.name === "a:br") yield { text: " ", element: own };
    else if (item.name === "a:fld" && /^(slidenum|datetime)/.test(type)) yield { text: type === "slidenum" ? "[slide number]" : "[date]", element: own };
    else if (item.name === "a:fld") yield { text: child(item, "a:t")?.children.join("") ?? "", element: own };
  }
}

const number = (value, parts) => (/^-?\d+$/.test(value) ? `${Number((Number(value) / parts).toFixed(2))} pt` : value);
const centimeters = (value) => Number((Number(value) / 360_000).toFixed(2));
const isOn = (value) => value === "1" || value === "true";

function readParagraph(element) {
  const facts = {};
  if (!element) return facts;
  const { algn, marL, marR, indent, rtl } = element.attributes;
  if (algn !== undefined) facts.align = ALIGN[algn] ?? algn;
  if (rtl !== undefined) facts.rtl = isOn(rtl);
  if (marL !== undefined) facts.left = number(marL, 12_700);
  if (marR !== undefined) facts.right = number(marR, 12_700);
  if (indent !== undefined) facts.first = indent.startsWith("-") ? say`hanging ${number(indent.slice(1), 12_700)}` : say`first line ${number(indent, 12_700)}`;
  for (const [name, fact] of [["a:spcBef", "before"], ["a:spcAft", "after"], ["a:lnSpc", "line"]]) {
    const spacing = child(element, name);
    if (!spacing) continue;
    const [part, points] = [child(spacing, "a:spcPct"), child(spacing, "a:spcPts")].map((item) => item?.attributes.val);
    if (points !== undefined) facts[fact] = fact === "line" ? say`exactly ${number(points, 100)}` : number(points, 100);
    else if (part !== undefined) facts[fact] = fact === "line" ? `${share(part) / 100}` : Number(share(part)) === 0 ? "0 pt" : `${share(part)}%`;
  }
  if (child(element, "a:buNone")) facts.bullet = "none";
  const sign = child(element, "a:buChar")?.attributes.char;
  if (sign !== undefined) facts.bullet = say`bullet ${sign}`;
  const numbers = child(element, "a:buAutoNum")?.attributes.type;
  if (numbers !== undefined) facts.bullet = say`numbers ${numbers}`;
  if (child(element, "a:buBlip")) facts.bullet = say`bullet with an image`;
  return facts;
}

// Parts of 100, which are written as "90%" or as 90000.
const share = (value) => Number((value.endsWith("%") ? Number(value.slice(0, -1)) : Number(value) / 1000).toFixed(2));

function readText(element) {
  const facts = {};
  if (!element) return facts;
  const { sz, b, i, u, strike, cap, baseline, spc } = element.attributes;
  if (sz !== undefined) facts.size = number(sz, 100);
  if (b !== undefined) facts.bold = isOn(b);
  if (i !== undefined) facts.italic = isOn(i);
  if (u !== undefined) facts.underline = UNDERLINES[u] ?? u;
  if (strike !== undefined) facts.strike = STRIKES[strike] ?? strike;
  if (cap !== undefined) facts.caps = CAPS[cap] ?? cap;
  if (baseline !== undefined) facts.script = share(baseline) === 0 ? "none" : share(baseline) > 0 ? say`superscript` : say`subscript`;
  if (spc !== undefined) facts.spacing = number(spc, 100);
  const color = fillOf(element);
  if (color) facts.color = color;
  const highlight = colorOf(child(element, "a:highlight"));
  if (highlight) facts.highlight = highlight;
  for (const [name, fact] of [["a:latin", "latin"], ["a:ea", "ea"]]) {
    const font = child(element, name)?.attributes.typeface;
    if (font) facts[fact] = font;
  }
  return facts;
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
  const own = color.name === "a:srgbClr" ? val?.toUpperCase() : (lastClr ?? val ?? Object.values(color.attributes).join(" "));
  const changes = color.children.filter(({ name }) => name).map(({ name, attributes }) => {
    const amount = attributes.val === undefined ? "" : ` ${share(attributes.val)}%`;
    return ` ${name.slice(2)}${amount}`;
  });
  return `${own}${changes.join("")}`;
}
