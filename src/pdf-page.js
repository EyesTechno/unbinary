import { isDamage } from "./pdf-errors.js";
import { Drawing, START } from "./pdf-drawing.js";
import { readFont, UNKNOWN } from "./pdf-fonts.js";
import { instructionsOf } from "./pdf-instructions.js";
import { PageText } from "./pdf-page-text.js";
import { Stream } from "./pdf-values.js";

// How many drawings can be one inside the other.
const MOST_INSIDE = 21;

// Gets the text and the images of the pages of a PDF.
export class PageReader {
  #pdf;
  #fonts = new Map();
  // Drawings that are being read, because one could be inside itself.
  #open = new Set();
  // The instructions of drawings that are in several places, such as a logo on every page. Undefined after the first
  // one.
  #repeated = new Map();
  #text;
  #images;

  constructor(pdf) {
    this.#pdf = pdf;
  }

  // Returns the lines of text, its images, the size of its instructions, and how many letters nobody can know.
  read({ page, resources }) {
    this.#text = new PageText();
    this.#images = new Set();
    const { content, isDamaged } = this.#contentOf(page);
    this.#draw(instructionsOf(content), resources, START, 0);
    return {
      lines: this.#text.lines(),
      images: [...this.#images],
      content,
      unknown: this.#text.count(UNKNOWN),
      isDamaged,
    };
  }

  fontOf(dict) {
    if (!(dict instanceof Map)) return undefined;
    if (!this.#fonts.has(dict)) this.#fonts.set(dict, readFont(this.#pdf, dict));
    return this.#fonts.get(dict);
  }

  addText(text, x, y, shape, width) {
    this.#text.add(text, x, y, shape, width);
  }

  addImage(image) {
    this.#images.add(image);
  }

  drawForm(form, resources, state, depth) {
    if (this.#open.has(form) || depth > MOST_INSIDE) return;
    this.#open.add(form);
    this.#draw(this.#instructionsOfForm(form), this.#pdf.find(form, "Resources") ?? resources, state, depth);
    this.#open.delete(form);
  }

  #draw(instructions, resources, state, depth) {
    new Drawing(this.#pdf, this, resources, state, depth).draw(instructions);
  }

  // The instructions of a page, which can be in several parts.
  #contentOf(page) {
    const contents = this.#pdf.find(page, "Contents");
    const parts = [];
    let isDamaged = false;
    for (const stream of Array.isArray(contents) ? this.#pdf.list(contents) : [contents]) {
      if (!(stream instanceof Stream)) continue;
      try {
        // An instruction can not go on in the next part.
        parts.push(this.#pdf.unpack(stream) ?? Buffer.alloc(0), Buffer.from("\n"));
      } catch (error) {
        if (!isDamage(error)) throw error;
        isDamaged = true;
      }
    }
    return { content: Buffer.concat(parts), isDamaged };
  }

  #instructionsOfForm(form) {
    const known = this.#repeated.get(form);
    if (known) return known;
    const instructions = instructionsOf(this.#pdf.unpackIfGood(form));
    // Most drawings are only in one place, and then nothing has to stay in memory.
    if (!this.#repeated.has(form)) {
      this.#repeated.set(form, undefined);
      return instructions;
    }
    const all = [...instructions];
    this.#repeated.set(form, all);
    return all;
  }
}
