// What a reviewer has to know about a chart, in few lines and with the same words for all the formats.
import { linesOrReason } from "./office.js";
import { list, say, word } from "./phrase.js";

// The kind of the series of a chart, such as "bar, horizontal, stacked". `name` is the one that Office has for it.
export function chartKind({ name, isHorizontal, isStacked, isPercent, isFilled, isOnSecondAxis }) {
  const details = [
    isHorizontal && say`horizontal`,
    isPercent && say`100% stacked`,
    isStacked && !isPercent && say`stacked`,
    isFilled && say`filled`,
    isOnSecondAxis && say`second y axis`,
  ];
  return list([word(name), ...details.filter(Boolean)]);
}

// "[y axis] Euros, from 0 to 100", or nothing if it has no title and the program chooses the rest.
export function* axisLines({ letter, isSecond, title, min, max, isLogarithmic, isReversed, isHidden }) {
  const details = [
    title,
    showLimits(min, max),
    isLogarithmic && say`logarithmic`,
    isReversed && say`reversed`,
    // Office adds a second one that nobody sees.
    isHidden && !isSecond && say`not shown`,
  ].filter(Boolean);
  if (details.length === 0) return;
  yield isSecond ? say`[second ${letter} axis] ${list(details)}` : say`[${letter} axis] ${list(details)}`;
}

function showLimits(min, max) {
  if (min !== undefined && max !== undefined) return say`from ${min} to ${max}`;
  if (min !== undefined) return say`from ${min}`;
  return max === undefined ? undefined : say`up to ${max}`;
}

// "Costs (bar): Infra = 500 | Web = 300". The names, the values and the sizes are maps, by the position of each point.
export function seriesWithValues(name, kind, { names, values, sizes }) {
  const points = [...values].map(([index, value]) => {
    const size = sizes.has(index) ? ` (size ${sizes.get(index)})` : "";
    return `${names.has(index) ? `${names.get(index)} = ` : ""}${value}${size}`;
  });
  return say`${name || say`(no name)`} (${kind}): ${points.join(" | ")}`;
}

// "[series B2:B9 by A2:A9] Costs (bar)", because the cells are shown already.
export function seriesWithRanges(name, kind, { names, values, sizes }) {
  const range = names ? say`${values} by ${names}` : values;
  return say`[series ${sizes ? say`${range}, sizes ${sizes}` : range}] ${name || say`(no name)`} (${kind})`;
}

// The lines of a chart in a sheet. `read` gives its title, which can be empty, and then the rest. If it is something
// else, it gives nothing.
export function* sheetChart(read) {
  const [title, ...lines] = linesOrReason(read);
  if (title === undefined) return;
  yield title ? say`[chart] ${title}` : say`[chart]`;
  yield* lines;
}

export const chartLabel = (text) => say`[label] ${text}`;

// A sheet, in quotes or not, with the sign that ends it: 'My data'! or Costs! It only starts where a reference can, so
// that long texts are read once.
const EXCEL_SHEETS = /(?<![^(),:$!\s])('(?:[^']|'')*'|[^'!(),:$\s]+)!|\$/g;
const OPENDOCUMENT_SHEETS = /(?<![^:$.\s])('(?:[^']|'')*'|[^'.:$\s]*)\.|\$/g;

export const showExcelRange = (range, sheet) => withoutSheet(range, sheet, EXCEL_SHEETS);
export const showOpenDocumentRange = (range, sheet) => withoutSheet(range, sheet, OPENDOCUMENT_SHEETS);

// "Costs!$B$2:$B$9" is B2:B9 in the sheet Costs. In OpenDocument, the end of a range says its sheet again.
function withoutSheet(range, sheet, sheets) {
  return range.replace(sheets, (sign, name, at) => {
    const isAgain = range[at - 1] === ":" || range.slice(at - 2, at) === ":$";
    return !name || isAgain || unquote(name) === sheet ? "" : sign;
  });
}

const unquote = (name) => name.replace(/^'(.*)'$/s, "$1").replaceAll("''", "'");
