import { child, drawingLinks, linesOrReason, paragraphText, readOfficeTree } from "./office.js";
import { chartLines } from "./office-charts.js";
import { say } from "./phrase.js";

// The text of the charts and SmartArt that a drawing links to, which is in other parts.
export function* graphicLines(zip, drawing, links) {
  for (const { type, part } of drawingLinks(drawing, links)) {
    const read = { chart: chartLines, chartEx: chartLines, diagramData: diagramLines }[type];
    if (!read || !part || !zip.has(part)) continue;
    const lines = linesOrReason(() => read(readOfficeTree(zip, part)));
    yield* lines.map((line) => say`  ${line}`);
  }
}

// The points of SmartArt as a list, with the ones that hang from others inside them.
function* diagramLines(root) {
  const points = new Map();
  for (const point of child(root, "dgm:ptLst")?.children ?? []) {
    if (point.name === "dgm:pt" && ["node", "doc", "asst"].includes(point.attributes.type ?? "node"))
      points.set(point.attributes.modelId, point);
  }
  const below = new Map();
  const inside = new Set();
  for (const { name, attributes } of child(root, "dgm:cxnLst")?.children ?? []) {
    const { type = "parOf", srcId, destId, srcOrd } = attributes ?? {};
    if (name !== "dgm:cxn" || type !== "parOf" || !points.has(srcId) || !points.has(destId)) continue;
    if (!below.has(srcId)) below.set(srcId, []);
    below.get(srcId).push({ id: destId, order: Number(srcOrd) });
    inside.add(destId);
  }

  const seen = new Set();
  function* show(id, level) {
    if (seen.has(id)) return;
    seen.add(id);
    const lines =
      child(points.get(id), "dgm:t")
        ?.children.filter(({ name }) => name === "a:p")
        .map(paragraphText) ?? [];
    const text = lines.join("<br>");
    if (text) yield `${"  ".repeat(level)}- ${text}`;
    const next = text ? level + 1 : level;
    for (const item of (below.get(id) ?? []).sort((a, b) => a.order - b.order)) yield* show(item.id, next);
  }
  for (const id of points.keys()) if (!inside.has(id)) yield* show(id, 0);
}
