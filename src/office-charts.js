// The charts of Word, PowerPoint and Excel, which are parts of their own with the same form.
import { axisLines, chartKind, chartLabel, seriesWithRanges, seriesWithValues, showExcelRange } from "./charts.js";
import { child, contents, descendants, paragraphText, textOf } from "./office.js";
import { say } from "./phrase.js";
import { showNumber } from "./sheet.js";

const NOTHING = new Set();
const GROUP = /^c:(\w+)Chart$/;
const LETTERS = { "c:catAx": "x", "c:dateAx": "x", "c:serAx": "z", "c:valAx": "y" };
// These have numbers in both axes, and the first one that they name is the x axis.
const WITHOUT_NAMES = new Set(["c:scatterChart", "c:bubbleChart"]);

// In documents, where the values are nowhere else.
export function* chartLines(root) {
  yield* titlesOf(root);
  yield* plotLines(
    root,
    (text) => text,
    (name, kind, series) => seriesWithValues(name, kind, pointsOfSeries(series)),
  );
}

// In the sheet with this name. The first line is the title, which can be empty.
export function* sheetChartLines(root, sheet) {
  yield [...titlesOf(root)].join("<br>");
  yield* plotLines(root, chartLabel, (name, kind, series) => {
    const range = (...names) => {
      const formula = formulaOf(firstOf(series, ...names));
      return formula && showExcelRange(formula, sheet);
    };
    const values = range("c:val", "c:yVal");
    // Some programs do not save the text of the cell with the name.
    const title = name || range("c:tx");
    if (!values) return say`[series] ${seriesWithValues(title, kind, pointsOfSeries(series))}`;
    return seriesWithRanges(title, kind, { values, names: range("c:cat", "c:xVal"), sizes: range("c:bubbleSize") });
  });
}

// The newest kinds, such as waterfall charts, have another form, and only their texts are read.
function titlesOf(root) {
  const chart = child(root, "c:chart");
  return textsOf(chart ? child(chart, "c:title") : root);
}

function* plotLines(root, showText, showSeries) {
  const plot = child(child(root, "c:chart"), "c:plotArea");
  const axes = readAxes(plot);
  for (const item of plot?.children ?? []) {
    const axis = axes.get(item);
    if (axis) {
      yield* axisLines(axis);
      yield* [...textsOf(child(item, "c:dispUnits"))].map(showText);
    } else if (GROUP.test(item.name)) yield* groupLines(item, axes, showText, showSeries);
  }
}

// The series of the same kind.
function* groupLines(group, axes, showText, showSeries) {
  const kind = kindOf(group, axes);
  for (const item of group.children) {
    if (item.name === "c:dLbls") yield* [...textsOf(item)].map(showText);
    if (item.name !== "c:ser") continue;
    yield showSeries([...pointsOf(child(item, "c:tx")).values()].join(" "), kind, item);
    yield* [...textsOf(child(item, "c:dLbls"))].map(showText);
  }
}

function kindOf(group, axes) {
  const valueOf = (name) => child(group, name)?.attributes.val;
  const ids = group.children.filter(({ name }) => name === "c:axId").map(({ attributes }) => attributes.val);
  const own = [...axes.values()].filter(({ id }) => ids.includes(id));
  return chartKind({
    name: GROUP.exec(group.name)[1],
    isHorizontal: valueOf("c:barDir") === "bar",
    isStacked: valueOf("c:grouping") === "stacked",
    isPercent: valueOf("c:grouping") === "percentStacked",
    isFilled: valueOf("c:radarStyle") === "filled",
    isOnSecondAxis: own.some(({ letter, isSecond }) => letter === "y" && isSecond),
  });
}

// The axes of a chart, by their element. The ones of the series on the right come after the main ones.
function readAxes(plot) {
  const items = plot?.children.filter(({ name }) => name) ?? [];
  const groups = items.filter(({ name }) => WITHOUT_NAMES.has(name));
  const across = new Set(groups.flatMap((group) => child(group, "c:axId")?.attributes.val ?? []));
  const axes = new Map();
  const seen = new Set();
  for (const item of items.filter(({ name }) => Object.hasOwn(LETTERS, name))) {
    const axis = readAxis(item);
    const letter = across.has(axis.id) ? "x" : LETTERS[item.name];
    axes.set(item, { ...axis, letter, isSecond: seen.has(letter) });
    seen.add(letter);
  }
  return axes;
}

function readAxis(item) {
  const scale = child(item, "c:scaling");
  const limit = (name) => {
    const value = child(scale, name)?.attributes.val;
    return value === undefined ? undefined : showNumber(value);
  };
  const deleted = child(item, "c:delete");
  return {
    id: child(item, "c:axId")?.attributes.val,
    title: [...textsOf(child(item, "c:title"))].join("<br>"),
    min: limit("c:min"),
    max: limit("c:max"),
    isLogarithmic: child(scale, "c:logBase") !== undefined,
    isReversed: child(scale, "c:orientation")?.attributes.val === "maxMin",
    isHidden: deleted !== undefined && !["0", "false"].includes(deleted.attributes.val),
  };
}

// The texts that somebody wrote, or that come from cells.
function* textsOf(element) {
  if (!element) return;
  for (const item of contents(element, NOTHING)) {
    if (item.name === "a:p") {
      const text = paragraphText(item);
      if (text) yield text;
    } else if (item.name === "c:strRef") yield* pointsOf({ children: [item] }).values();
    else yield* textsOf(item);
  }
}

const firstOf = (element, ...names) => names.map((name) => child(element, name)).find(Boolean);

const pointsOfSeries = (series) => ({
  names: pointsOf(firstOf(series, "c:cat", "c:xVal")),
  values: pointsOf(firstOf(series, "c:val", "c:yVal")),
  sizes: pointsOf(child(series, "c:bubbleSize")),
});

function formulaOf(element) {
  const formula = element && [...descendants(element)].find(({ name }) => name === "c:f");
  return formula && textOf(formula);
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
      return [Number(point.attributes.idx), isNumber ? showNumber(value) : value];
    }),
  );
}
