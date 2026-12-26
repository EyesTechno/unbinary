import { Unreadable } from "./limits.js";
import { child, descendants, drawingLinks, readOfficeTree, textOf } from "./office.js";

// The text of the charts and SmartArt that a drawing links to, which is in other parts.
export function* graphicLines(zip, drawing, links) {
  for (const { type, part } of drawingLinks(drawing, links)) {
    const read = { chart: chartLines, chartEx: chartLines, diagramData: diagramLines }[type];
    if (!read || !part || !zip.has(part)) continue;
    let lines;
    try {
      lines = [...read(readOfficeTree(zip, part))];
    } catch (error) {
      // The rest of the document can still be read.
      if (!(error instanceof Unreadable)) throw error;
      lines = [`(not shown: ${error.message})`];
    }
    yield* lines.map((line) => `  ${line}`);
  }
}

// Titles and labels, and one line for each series: "Sales (bar): North = 4.3 | South = 2.5".
function* chartLines(element, kind = "") {
  for (const item of element.children) {
    if (typeof item === "string") continue;
    if (item.name === "a:p") {
      const text = paragraphText(item);
      if (text) yield text;
    } else if (item.name === "c:ser") {
      const name = [...pointsOf(child(item, "c:tx")).values()].join(" ") || "(no name)";
      yield `${name} (${kind}): ${seriesValues(item).join(" | ")}`;
      for (const label of item.children.filter((part) => part.name === "c:dLbls")) yield* chartLines(label);
    } else if (item.name === "c:strRef") yield* pointsOf({ children: [item] }).values();
    else yield* chartLines(item, /^c:(\w+)Chart$/.exec(item.name)?.[1] ?? kind);
  }
}

function seriesValues(series) {
  const names = pointsOf(child(series, "c:cat") ?? child(series, "c:xVal"));
  const values = pointsOf(child(series, "c:val") ?? child(series, "c:yVal"));
  const sizes = pointsOf(child(series, "c:bubbleSize"));
  return [...values].map(([index, value]) => {
    const size = sizes.has(index) ? ` (size ${sizes.get(index)})` : "";
    return `${names.has(index) ? `${names.get(index)} = ` : ""}${value}${size}`;
  });
}

// The values that the program saved, by their position. The ones in the workbook inside can be newer.
function pointsOf(element) {
  const points = new Map();
  if (!element) return points;
  const levels = [...descendants(element)].filter(({ name }) => name === "c:lvl");
  if (levels.length > 0) {
    // The first level has all the names, and the others only have one where a group starts.
    const [names, ...groups] = levels.map(readPoints);
    for (const [index, name] of names) {
      const outer = groups.map((group) => [...group].filter(([start]) => start <= index).at(-1)?.[1]);
      points.set(index, [...outer.reverse(), name].filter(Boolean).join(" / "));
    }
    return points;
  }
  if (child(element, "c:v")) points.set(0, textOf(child(element, "c:v")));
  for (const item of descendants(element)) {
    if (/^c:(str|num)(Cache|Lit)$/.test(item.name))
      for (const [index, value] of readPoints(item)) points.set(index, value);
  }
  return points;
}

function readPoints(element) {
  const isNumber = element.name.startsWith("c:num");
  const points = element.children.filter(({ name }) => name === "c:pt");
  return new Map(
    points.map((point) => {
      const value = textOf(child(point, "c:v") ?? { children: [] });
      return [
        Number(point.attributes.idx),
        isNumber && value !== "" && Number.isFinite(Number(value)) ? String(Number(value)) : value,
      ];
    }),
  );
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

function paragraphText(element) {
  let text = "";
  for (const { name, children } of descendants(element)) {
    if (name === "a:t") text += children.filter((item) => typeof item === "string").join("");
    else if (name === "a:br") text += "<br>";
  }
  return text.trim();
}
