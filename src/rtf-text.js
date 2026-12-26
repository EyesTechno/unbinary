// Text that goes to its own place: the document, a note, a text box or a header.
export class Text {
  lines = [];
  line = "";
  // The lines of the cell that is being read, and the cells of its row.
  cell = [];
  cells = [];
  boxes = [];
  isItem = false;
  // If the line goes on after a line break, in the same paragraph.
  isContinued = false;
  isEndnote = false;
  level = 0;
  // From 1 to 9 if the paragraph is a heading.
  heading = 0;

  endLine(inTable) {
    const start = this.#start();
    // Two changes of the same kind together are one.
    const line = start + this.line.replace(/\+}{\+|-\]\[-/g, "").trimEnd();
    if (inTable) this.cell.push(line);
    else {
      this.endRow();
      this.lines.push(line, ...this.boxes);
      this.boxes = [];
    }
    this.line = "";
    this.isItem = false;
    this.isContinued = false;
  }

  // The headings with a number are in a list too.
  #start() {
    if (this.heading > 0 && !this.isContinued) return `${"#".repeat(this.heading)} `;
    return this.isItem ? `${"  ".repeat(this.level)}- ` : "";
  }

  // A line break inside a paragraph. The text boxes wait for the end of the paragraph.
  breakLine(inTable) {
    const { boxes } = this;
    const isInList = this.isItem && this.heading === 0;
    this.boxes = [];
    this.endLine(inTable);
    this.boxes = boxes;
    this.isContinued = true;
    if (isInList) this.line = "  ";
  }

  endCell() {
    if (this.line !== "" || this.isItem) this.endLine(true);
    this.cells.push(this.cell.join("<br>"));
    this.cell = [];
    this.isContinued = false;
  }

  endRow() {
    if (this.cell.length > 0) this.endCell();
    if (this.cells.length === 0) return;
    this.lines.push(`| ${this.cells.join(" | ")} |`, ...this.boxes);
    this.cells = [];
    this.boxes = [];
  }

  end() {
    if (this.line !== "" || this.isItem) this.endLine(this.cells.length > 0);
    this.endRow();
    this.lines.push(...this.boxes);
    while (this.lines.at(-1) === "") this.lines.pop();
    return this.lines;
  }
}
