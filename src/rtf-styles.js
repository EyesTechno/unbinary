// "heading 1", or "heading 1,Chapter" with the other names that a person gave it. The name is in English in every
// language.
const HEADING = /^heading ([1-9])\s*(?:,|;|$)/i;
const MOST_PARENTS = 20;

// The styles of the paragraphs of an RTF file, by their number.
export class Styles {
  #styles = new Map();

  // Its name and its parent come later. Returns the style, to add them.
  add(number) {
    const style = { name: "", parent: undefined };
    this.#styles.set(number, style);
    return style;
  }

  // The level of the heading that a style is, or 0.
  headingOf(number) {
    let style = this.#styles.get(number);
    // Styles take what they do not say from the one they are based on. The limit is for loops.
    for (let step = 0; style && step < MOST_PARENTS; step++) {
      const level = HEADING.exec(style.name.trim())?.[1];
      if (level) return Number(level);
      style = this.#styles.get(style.parent);
    }
    return 0;
  }
}
