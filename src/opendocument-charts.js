// The charts of OpenDocument, which are documents inside others.
import { posix } from "node:path";
import {
  axisLines,
  chartKind,
  chartLabel,
  seriesWithRanges,
  seriesWithValues,
  sheetChart,
  showOpenDocumentRange,
} from "./charts.js";
import { child, descendants, textOf } from "./office.js";
import { Reader, readTree } from "./opendocument.js";
import { say } from "./phrase.js";
import { columnNumber, showNumber } from "./sheet.js";

// The kinds that have another name in Office.
const KINDS = { circle: "pie", ring: "doughnut", "filled-radar": "radar" };
const WITHOUT_AXES = /^(pie|doughnut)/;
// A chart can have its own values, in a table with this name: "local-table.$B$2:.$B$4".
const OWN_VALUES = /^\$?'?local-table'?\.\$?([A-Z]+)\$?(\d+)(?::.*\.\$?([A-Z]+)\$?(\d+))?$/;

// The lines of the chart in this folder of the file, in the sheet with this name, or none if it is something else, such
// as a formula.
export function* chartLines(zip, folder, sheet) {
  const part = posix.join(folder, "content.xml");
  if (!zip.has(part)) return;
  yield* sheetChart(() => {
    const document = readTree(zip, part);
    const chart = child(child(child(document, "office:body"), "office:chart"), "chart:chart");
    return chart ? new Chart(document, chart, sheet).lines() : [];
  });
}

class Chart {
  #chart;
  #plot;
  #sheet;
  // The properties of each style.
  #styles = new Map();
  #values;

  constructor(document, chart, sheet) {
    this.#chart = chart;
    this.#plot = child(chart, "chart:plot-area") ?? { attributes: {}, children: [] };
    this.#sheet = sheet;
    this.#values = new OwnValues(chart);
    for (const { attributes, children } of child(document, "office:automatic-styles")?.children ?? []) {
      const properties = child({ children: children ?? [] }, "style:chart-properties");
      if (properties) this.#styles.set(attributes["style:name"], properties.attributes);
    }
  }

  // The first one is the title, which can be empty.
  *lines() {
    yield ["chart:title", "chart:subtitle"]
      .map((name) => readText(child(this.#chart, name)))
      .filter(Boolean)
      .join("<br>");
    const series = this.#allOf("chart:series");
    for (const item of series) {
      yield this.#seriesLine(item, series[0]);
      for (const part of descendants(item)) if (part.name === "chart:data-label") yield* labelLines(part);
    }
    if (WITHOUT_AXES.test(this.#kindOf(this.#chart).name)) return;
    for (const axis of this.#allOf("chart:axis")) yield* axisLines(this.#readAxis(axis));
  }

  #allOf = (name) => this.#plot.children.filter((item) => item.name === name);

  #propertiesOf = ({ attributes }) => this.#styles.get(attributes["chart:style-name"]) ?? {};

  #kindOf(item) {
    const own = (item.attributes["chart:class"] ?? this.#chart.attributes["chart:class"] ?? "").replace(/^chart:/, "");
    const is = (name) => this.#propertiesOf(this.#plot)[`chart:${name}`] === "true";
    return {
      name: `${KINDS[own] ?? own}${is("three-dimensional") ? "3D" : ""}`,
      isHorizontal: is("vertical"),
      isStacked: is("stacked"),
      isPercent: is("percentage"),
      isFilled: own === "filled-radar",
      isOnSecondAxis: item.attributes["chart:attached-axis"] === "secondary-y",
    };
  }

  #seriesLine(series, first) {
    const name = this.#nameOf(series);
    const kind = chartKind(this.#kindOf(series));
    const ranges = this.#rangesOf(series, first);
    if (!OWN_VALUES.test(ranges.values)) {
      const show = (range) => range && showOpenDocumentRange(range, this.#sheet);
      return seriesWithRanges(name, kind, {
        values: show(ranges.values),
        names: show(ranges.names),
        sizes: show(ranges.sizes),
      });
    }
    const read = (range) => this.#values.read(range ?? "");
    const points = { values: read(ranges.values), names: read(ranges.names), sizes: read(ranges.sizes) };
    return say`[series] ${seriesWithValues(name, kind, points)}`;
  }

  // What a series does not say about the names or the x axis is as in the first one.
  #rangesOf(series, first) {
    const rangeOf = (item) => item?.attributes["table:cell-range-address"];
    const domains = (item) => item.children.filter(({ name }) => name === "chart:domain").map(rangeOf);
    const [own, shared] = [domains(series), domains(first)];
    const values = series.attributes["chart:values-cell-range-address"] ?? "";
    if (this.#kindOf(series).name.startsWith("bubble")) {
      return { values: own[0] ?? shared[0], names: own[1] ?? shared[1], sizes: values };
    }
    const categories = this.#allOf("chart:axis").map((axis) => rangeOf(child(axis, "chart:categories")));
    return { values, names: own[0] ?? shared[0] ?? categories.find(Boolean) };
  }

  #nameOf({ attributes }) {
    const place = attributes["chart:label-cell-address"];
    if (place) return this.#values.textAt(place) ?? showOpenDocumentRange(place, this.#sheet);
    // LibreOffice puts it in quotes.
    return attributes["loext:label-string"]?.replace(/^"(.*)"$/s, "$1").replaceAll('""', '"');
  }

  #readAxis(axis) {
    const properties = this.#propertiesOf(axis);
    const limit = (name) => (properties[name] === undefined ? undefined : showNumber(properties[name]));
    return {
      letter: axis.attributes["chart:dimension"],
      isSecond: axis.attributes["chart:name"]?.startsWith("secondary"),
      title: readText(child(axis, "chart:title")),
      min: limit("chart:minimum"),
      max: limit("chart:maximum"),
      isLogarithmic: properties["chart:logarithmic"] === "true",
      isReversed: properties["chart:reverse-direction"] === "true",
      isHidden: properties["chart:visible"] === "false",
    };
  }
}

// The table inside a chart, with its own values or a copy of the ones of the sheet.
class OwnValues {
  #rows;
  // The text of the first cell of each range of the sheet.
  #texts = new Map();

  constructor(chart) {
    const table = child(chart, "table:table") ?? { children: [] };
    const rows = [...descendants(table)].filter(({ name }) => name === "table:table-row");
    this.#rows = rows.map(({ children }) => children.filter(({ name }) => name === "table:table-cell"));
    for (const cell of this.#rows.flat()) {
      const place = child(child(cell, "draw:g"), "svg:desc");
      if (place) this.#texts.set(textOf(place), readText(cell));
    }
  }

  textAt(place) {
    return this.#texts.get(place) ?? this.read(place).get(0);
  }

  // The values of a range, by their position.
  read(range) {
    const [, left, top, right = left, bottom = top] = OWN_VALUES.exec(range) ?? [];
    if (!left) return new Map();
    const rows = this.#rows.slice(Number(top) - 1, Number(bottom));
    const cells = rows.flatMap((row) => row.slice(columnNumber(left) - 1, columnNumber(right)));
    return new Map(cells.map((cell, index) => [index, readValue(cell)]));
  }
}

function readValue(cell) {
  const number = cell.attributes["office:value"];
  return number === undefined ? readText(cell) : showNumber(number);
}

function readText(element) {
  if (!element) return "";
  return [...new Reader({ children: [] }).blocks(element)].filter((line) => line.trim()).join("<br>");
}

function* labelLines(label) {
  const text = readText(label);
  if (text) yield chartLabel(text);
}
