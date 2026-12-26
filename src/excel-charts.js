import { sheetChart } from "./charts.js";
import { sheetChartLines } from "./office-charts.js";
import { drawingLinks, linesOrReason, readOfficeTree, relationships } from "./office.js";

const CHARTS = new Set(["chart", "chartEx"]);

// The lines of the charts of a sheet, whose name is `name`.
export function* chartLines(zip, sheet, name) {
  for (const { type, part: drawing } of relationships(zip, sheet)) {
    if (type !== "drawing" || !drawing || !zip.has(drawing)) continue;
    const links = relationships(zip, drawing).filter(
      (link) => CHARTS.has(link.type) && link.part && zip.has(link.part),
    );
    // If the drawing is damaged, its shapes say it.
    for (const { part } of linesOrReason(() => drawingLinks(readOfficeTree(zip, drawing), links))) {
      if (part) yield* sheetChart(() => sheetChartLines(readOfficeTree(zip, part), name));
    }
  }
}
