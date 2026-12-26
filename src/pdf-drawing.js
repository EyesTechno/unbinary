import { LIMITS } from "./limits.js";
import { plainText } from "./pdf-plain-text.js";
import { Name, Stream, Text } from "./pdf-values.js";

// Six numbers that say how something is moved, turned and scaled.
const STILL = [1, 0, 0, 1, 0, 0];
const combine = (first, then) => [
  first[0] * then[0] + first[1] * then[2],
  first[0] * then[1] + first[1] * then[3],
  first[2] * then[0] + first[3] * then[2],
  first[2] * then[1] + first[3] * then[3],
  first[4] * then[0] + first[5] * then[2] + then[4],
  first[4] * then[1] + first[5] * then[3] + then[5],
];
const moved = (x, y, matrix) => combine([1, 0, 0, 1, x, y], matrix);

// How the letters are drawn until an instruction changes it.
export const START = { matrix: STILL, size: 1, char: 0, word: 0, scale: 1, rise: 0, leading: 0 };

// Follows the instructions of a page, or of a drawing that is inside it. What it finds goes to `page`, which has:
// - `fontOf(dict)`.
// - `addText(text, x, y, shape, width)`, for each letter.
// - `addImage(stream)`.
// - `drawForm(stream, resources, state, depth)`, for a drawing inside this one.
export class Drawing {
  #pdf;
  #page;
  #resources;
  #depth;
  #state;
  #saved = [];
  // Where the next letter goes, and where its line starts.
  #place = STILL;
  #line = STILL;
  // The parts that are open, each with the text that it says that it is, if it does.
  #marks = [];

  constructor(pdf, page, resources, state, depth) {
    this.#pdf = pdf;
    this.#page = page;
    this.#resources = resources;
    this.#state = { ...state };
    this.#depth = depth;
  }

  static #actions = {
    q: (drawing) => drawing.#save(),
    Q: (drawing) => drawing.#restore(),
    cm: (drawing, ...matrix) => drawing.#set({ matrix: combine(matrix, drawing.#state.matrix) }),
    gs: (drawing, name) => drawing.#useSettings(name),
    Do: (drawing, name) => drawing.#drawObject(name),

    BT: (drawing) => drawing.#goTo(STILL),
    Tm: (drawing, ...matrix) => drawing.#goTo(matrix),
    Td: (drawing, x, y) => drawing.#goToLine(x, y),
    TD: (drawing, x, y) => {
      drawing.#set({ leading: -y });
      drawing.#goToLine(x, y);
    },
    "T*": (drawing) => drawing.#goToNextLine(),

    Tf: (drawing, name, size) => drawing.#setFont(drawing.#find("Font", name), size),
    Tc: (drawing, char) => drawing.#set({ char }),
    Tw: (drawing, word) => drawing.#set({ word }),
    Tz: (drawing, percent) => drawing.#set({ scale: percent / 100 }),
    TL: (drawing, leading) => drawing.#set({ leading }),
    Ts: (drawing, rise) => drawing.#set({ rise }),

    Tj: (drawing, text) => drawing.#show(text),
    TJ: (drawing, items) => drawing.#showAll(items),
    "'": (drawing, text) => {
      drawing.#goToNextLine();
      drawing.#show(text);
    },
    '"': (drawing, word, char, text) => {
      drawing.#set({ word, char });
      drawing.#goToNextLine();
      drawing.#show(text);
    },

    BMC: (drawing) => drawing.#marks.push({}),
    BDC: (drawing, _, properties) => drawing.#openMark(properties),
    EMC: (drawing) => drawing.#marks.pop(),
  };

  draw(instructions) {
    for (const { word, values } of instructions) Drawing.#actions[word](this, ...values);
  }

  #find(kind, name) {
    return this.#pdf.find(this.#resources, kind, name?.name);
  }

  #set(changes) {
    Object.assign(this.#state, changes);
  }

  #save() {
    if (this.#saved.length < LIMITS.depth) this.#saved.push({ ...this.#state });
  }

  #restore() {
    this.#state = this.#saved.pop() ?? this.#state;
  }

  #setFont(dict, size) {
    this.#set({ font: this.#page.fontOf(dict), size });
  }

  #useSettings(name) {
    const font = this.#pdf.find(this.#find("ExtGState", name), "Font");
    if (Array.isArray(font)) this.#setFont(this.#pdf.get(font[0]), this.#pdf.get(font[1]));
  }

  #goTo(matrix) {
    this.#place = matrix;
    this.#line = matrix;
  }

  #goToLine(x, y) {
    this.#goTo(moved(x, y, this.#line));
  }

  #goToNextLine() {
    this.#goToLine(0, -this.#state.leading);
  }

  #advance(length) {
    const { font, scale } = this.#state;
    this.#place = font?.isVertical ? moved(0, length, this.#place) : moved(length * scale, 0, this.#place);
  }

  // Texts, and numbers that say how far the next one is, in parts of 1000 of the size.
  #showAll(items) {
    for (const item of Array.isArray(items) ? items : []) {
      if (typeof item === "number") this.#advance((-item / 1000) * this.#state.size);
      else this.#show(item);
    }
  }

  #show(value) {
    const { font, size, char, word, scale, rise, matrix } = this.#state;
    if (!(value instanceof Text) || !font) return;
    const at = combine(this.#place, matrix);
    const shape = shapeOf(combine([size * scale, 0, 0, size, 0, rise], at), font.isVertical);
    // Only the place changes from one letter to the next.
    const [right, up] = font.isVertical ? [at[2], at[3]] : [at[0] * scale, at[1] * scale];
    let { x, y } = shape;
    let total = 0;
    for (const { text, width, isSpace } of font.codes(value.bytes)) {
      this.#page.addText(this.#actualText(text), x, y, shape, width);
      const length = font.isVertical ? -size - char : width * size + char + (isSpace ? word : 0);
      x += length * right;
      y += length * up;
      total += length;
    }
    this.#advance(total);
  }

  #openMark(properties) {
    const dict = properties instanceof Name ? this.#find("Properties", properties) : properties;
    const text = this.#pdf.find(dict, "ActualText");
    this.#marks.push(text instanceof Text ? { actual: plainText(text) } : {});
  }

  // Some parts say which text they are, in place of the one of their letters. It goes in the first one.
  #actualText(text) {
    const mark = this.#marks.length > 0 ? this.#marks.find(({ actual }) => actual !== undefined) : undefined;
    if (!mark) return text;
    const { actual } = mark;
    mark.actual = "";
    return actual;
  }

  #drawObject(name) {
    const item = this.#find("XObject", name);
    if (!(item instanceof Stream)) return;
    const kind = this.#pdf.find(item, "Subtype")?.name;
    if (kind === "Image") this.#page.addImage(item);
    if (kind !== "Form") return;
    const own = this.#pdf.list(item, "Matrix");
    const matrix = own.length === 6 ? combine(own, this.#state.matrix) : this.#state.matrix;
    this.#page.drawForm(item, this.#resources, { ...this.#state, matrix }, this.#depth + 1);
  }
}

// Where a letter is, how large, and in which direction it goes.
function shapeOf([right, up, back, high, x, y], isVertical) {
  const length = Math.hypot(right, up) || 1;
  return { x, y, right, up, direction: [right / length, up / length], size: Math.hypot(back, high) || 1, isVertical };
}
