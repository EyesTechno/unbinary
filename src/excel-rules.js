import { color } from "./excel-styles.js";
import { descendants, isTrue, readOfficeTree, relationships } from "./office.js";
import { list, say, word } from "./phrase.js";
import { sortRanges } from "./sheet.js";

// Characters that XML does not allow, or that it would change, are like "_x000D_" in some texts.
export const decode = (raw) =>
  raw.replace(/_x([\da-f]{4})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

// The parts of a sheet with its rules, which come after the rows.
export const RULES = new Set(["s:autoFilter", "s:conditionalFormatting", "s:dataValidations", "s:extLst"]);

const OPERATORS = {
  equal: "=",
  notEqual: "<>",
  greaterThan: ">",
  lessThan: "<",
  greaterThanOrEqual: ">=",
  lessThanOrEqual: "<=",
};
const VALIDATIONS = {
  whole: say`whole number`,
  decimal: say`number`,
  textLength: say`text length`,
  custom: say`formula`,
};
const CONDITIONS = {
  duplicateValues: say`duplicate`,
  uniqueValues: say`unique`,
  containsBlanks: say`blank`,
  notContainsBlanks: say`not blank`,
  containsErrors: say`error`,
  notContainsErrors: say`not an error`,
};
const TEXTS = {
  containsText: (words) => say`contains ${words}`,
  notContainsText: (words) => say`does not contain ${words}`,
  beginsWith: (words) => say`begins with ${words}`,
  endsWith: (words) => say`ends with ${words}`,
};

// One line for each filter, conditional format and validation rule.
export function ruleLines(elements, styles) {
  const filters = elements.filter(({ name }) => name === "s:autoFilter");
  const conditions = [];
  const validations = [];
  for (const element of elements) {
    styles.nameColors(element);
    // The rules that older versions do not know are in another place, with other prefixes.
    for (const item of [element, ...descendants(element)]) {
      if (local(item) === "conditionalFormatting") conditions.push(...conditionsOf(item, styles));
      else if (local(item) === "dataValidation") validations.push(validation(item));
    }
  }
  conditions.sort((a, b) => a.priority - b.priority);
  const filterLines = filters.map(({ attributes }) => say`[filter ${attributes.ref}]`);
  return [...filterLines, ...conditions.map(({ line }) => line), ...validations];
}

const local = ({ name = "" }) => name.replace(/^(s|x14|xm):/, "");
const find = (element, name) => element?.children.find((item) => local(item) === name);
const all = (element, name) => element?.children.filter((item) => local(item) === name) ?? [];
const text = (element) =>
  element?.children
    .map((item) => (typeof item === "string" ? item : text(item)))
    .join("")
    .trim() ?? "";
const cellsOf = (element) => {
  const cells = element.attributes.sqref ?? text(find(element, "sqref"));
  return sortRanges(cells.split(/\s+/)).join(" ");
};
export const quoted = (...parts) => `"${decode(parts.filter(Boolean).join(": "))}"`;

function compare(operator, first, second) {
  if (operator === "between") return say`between ${first} and ${second}`;
  if (operator === "notBetween") return say`not between ${first} and ${second}`;
  return `${OPERATORS[operator] ?? operator} ${first}`;
}

function validation(item) {
  const { type = "none", operator = "between", errorStyle, ...rest } = item.attributes;
  const { promptTitle, prompt, errorTitle, error } = rest;
  const first = text(find(item, "formula1"));
  const second = text(find(item, "formula2"));
  const kind = VALIDATIONS[type] ?? word(type);
  let rule = say`${kind} ${compare(operator, first, second)}`;
  if (type === "none") rule = say`any value`;
  else if (type === "list" || type === "custom") rule = say`${kind} ${first}`;
  const found = [
    rule,
    type !== "none" && !isTrue(rest.allowBlank) && say`not blank`,
    type === "list" && isTrue(rest.showDropDown) && say`without a menu`,
    type !== "none" && !isTrue(rest.showErrorMessage) && say`accepts other values`,
    errorStyle && errorStyle !== "stop" && say`only a ${word(errorStyle)}`,
    (promptTitle || prompt) && say`message ${quoted(promptTitle, prompt)}`,
    (errorTitle || error) && say`error ${quoted(errorTitle, error)}`,
  ];
  return say`[validation ${cellsOf(item)}] ${list(found.filter(Boolean))}`;
}

function conditionsOf(element, styles) {
  const found = [];
  for (const rule of all(element, "cfRule")) {
    const { priority, dxfId, stopIfTrue } = rule.attributes;
    // The newer version of a data bar only says more about one that is already there.
    if (rule.name === "x14:cfRule" && rule.attributes.type === "dataBar") continue;
    const format = styles.describeChange(dxfId === undefined ? find(rule, "dxf") : Number(dxfId));
    let line = condition(rule);
    if (format) line = say`${line}: ${format}`;
    if (isTrue(stopIfTrue)) line = say`${line}, and stop`;
    found.push({ priority: Number(priority ?? 0), line: say`[conditional ${cellsOf(element)}] ${line}` });
  }
  return found;
}

function condition(rule) {
  const { type, operator, text: words, timePeriod } = rule.attributes;
  const formulas = [...all(rule, "formula"), ...all(rule, "f")].map(text);
  if (type in CONDITIONS) return CONDITIONS[type];
  if (type in TEXTS && words) return TEXTS[type](words.startsWith('"') ? words : quoted(words));
  switch (type) {
    case "cellIs":
      return say`value ${compare(operator, ...formulas)}`;
    case "expression":
    case "containsText":
    case "notContainsText":
    case "beginsWith":
    case "endsWith":
      return `=${formulas[0] ?? ""}`;
    case "top10":
      return rankCondition(rule.attributes);
    case "aboveAverage":
      return averageCondition(rule.attributes);
    case "timePeriod":
      return say`date ${word(timePeriod)}`;
    case "colorScale":
      return colorsCondition(find(rule, "colorScale"));
    case "dataBar":
      return barsCondition(find(rule, "dataBar"));
    case "iconSet":
      return iconsCondition(find(rule, "iconSet"));
    default:
      return word(type) ?? "";
  }
}

function rankCondition({ rank = "10", percent, bottom }) {
  const sign = isTrue(percent) ? "%" : "";
  return isTrue(bottom) ? say`bottom ${rank}${sign}` : say`top ${rank}${sign}`;
}

function averageCondition({ aboveAverage = "1", equalAverage, stdDev }) {
  const isEqual = isTrue(equalAverage);
  const above = isEqual ? say`above or equal to average` : say`above average`;
  const below = isEqual ? say`below or equal to average` : say`below average`;
  const shown = isTrue(aboveAverage) ? above : below;
  return stdDev ? say`${shown} by ${stdDev} deviations` : shown;
}

function colorsCondition(scale) {
  const colors = all(scale, "color").map(color);
  const steps = limits(scale).map((limit, index) => say`${limit} ${colors[index]}`);
  return say`colors ${list(steps, say` to `)}`;
}

function barsCondition(bars) {
  return say`bars ${list(limits(bars), say` to `)} ${color(find(bars, "color"))}`;
}

function iconsCondition(icons) {
  const kind = icons?.attributes.iconSet ?? "3TrafficLights1";
  const shown = isTrue(icons?.attributes.reverse) ? say`${kind} reversed` : kind;
  return say`icons ${shown} from ${list(limits(icons))}`;
}

// Where each color, bar or icon starts: "min", "percent 50" or "num 10".
const limits = (element) =>
  all(element, "cfvo").map((item) => {
    const { type, val } = item.attributes;
    const value = type === "min" || type === "max" ? "" : (val ?? text(item));
    return value === "" ? word(type) : say`${word(type)} ${value}`;
  });

// "[table Sales A1:C9] Region | Price | Total =[Price]*2 (sum)", with the formula and total of each column.
export function tableLines(zip, sheet) {
  const lines = new Map();
  for (const { type, part } of relationships(zip, sheet)) {
    if (type !== "table" || !part || !zip.has(part)) continue;
    const table = readOfficeTree(zip, part);
    const { displayName, name, ref = "", totalsRowCount = "0" } = table.attributes;
    const hasTotals = totalsRowCount !== "0";
    const columns = all(find(table, "tableColumns"), "tableColumn").map((column) => showColumn(column, hasTotals));
    lines.set(ref, say`[table ${displayName ?? name} ${ref}] ${list(columns, " | ")}`);
  }
  return sortRanges([...lines.keys()]).map((ref) => lines.get(ref));
}

function showColumn(column, hasTotals) {
  const { name = "", totalsRowFunction: total = "none", totalsRowLabel: label } = column.attributes;
  const formula = text(find(column, "calculatedColumnFormula"));
  const custom = text(find(column, "totalsRowFormula"));
  let last = word(total);
  if (custom) last = `=${custom}`;
  else if (total === "none") last = label && quoted(label);
  const shown = `${decode(name)}${formula ? ` =${formula}` : ""}`;
  return last && hasTotals ? say`${shown} (${last})` : shown;
}
