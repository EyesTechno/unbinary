// Text that goes to its own place: the document, a note, a text box or a header.
export class Text {
  lines = [];
  line = "";
  // The lines of the cell that is being read, and the cells of its row.
  cell = [];
  cells = [];
  boxes = [];
  isItem = false;
  isEndnote = false;
  level = 0;

  endLine(inTable) {
    const start = this.isItem ? `${"  ".repeat(this.level)}- ` : "";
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
  }

  // A line break inside a paragraph. The text boxes wait for the end of the paragraph.
  breakLine(inTable) {
    const { boxes } = this;
    this.boxes = [];
    this.endLine(inTable);
    this.boxes = boxes;
  }

  endCell() {
    if (this.line !== "" || this.isItem) this.endLine(true);
    this.cells.push(this.cell.join("<br>"));
    this.cell = [];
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
