import { paragraphText } from "./graphics.js";
import { contents, linesOrReason, readOfficeTree, relationships } from "./office.js";
import { say } from "./phrase.js";

const NOTHING = new Set();

// One line for each shape or text box of a sheet that has text.
export function* shapeLines(zip, sheet) {
  for (const { type, part } of relationships(zip, sheet)) {
    if (type !== "drawing" || !part || !zip.has(part)) continue;
    for (const text of linesOrReason(() => shapeTexts(readOfficeTree(zip, part)))) yield say`[shape] ${text}`;
  }
}

function* shapeTexts(element) {
  for (const item of contents(element, NOTHING)) {
    if (item.name === "xdr:txBody") {
      const paragraphs = item.children.filter(({ name }) => name === "a:p").map(paragraphText);
      // Every shape has a paragraph, even if nobody wrote in it.
      if (paragraphs.some(Boolean)) yield paragraphs.join("<br>");
    } else yield* shapeTexts(item);
  }
}
