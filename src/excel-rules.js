import { color } from "./excel-styles.js";
import { descendants, readOfficeTree, relationships } from "./office.js";
import { sortRanges } from "./sheet.js";

// Characters that XML does not allow, or that it would change, are like "_x000D_" in some texts.
export const decode = (raw) =>
  raw.replace(/_x([\da-f]{4})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

// The parts of a sheet with its rules, which come after the rows.
export const RULES = new Set(["s:autoFilter", "s:conditionalFormatting", "s:dataValidations", "s:extLst"]);

const OPERATORS = {
  between: "between",
  notBetween: "not between",
  equal: "=",
  notEqual: "<>",
  greaterThan: ">",
  lessThan: "<",
  greaterThanOrEqual: ">=",
  lessThanOrEqual: "<=",
};
const VALIDATIONS = { whole: "whole number", decimal: "number", textLength: "text length", custom: "formula" };
const CONDITIONS = {
  duplicateValues: "duplicate",
  uniqueValues: "unique",
  containsBlanks: "blank",
  notContainsBlanks: "not blank",
  containsErrors: "error",
  notContainsErrors: "not an error",
};
const TEXTS = { containsText: "contains", notContainsText: "does not contain", beginsWith: "begins with", endsWith: "ends with" };

// One line for each filter, conditional format and validation rule.
export function ruleLines(elements, styles) {
  const filters = elements.filter(({ name }) => name === "s:autoFilter").map(({ attributes }) => `[filter ${attributes.ref}]`);
  const conditions = [];
  const validations = [];
  for (const element of elements) {
    // The rules that older versions do not know are in another place, with other prefixes.
    for (const item of [element, ...descendants(element)]) {
      if (local(item) === "conditionalFormatting") conditions.push(...conditionsOf(item, styles));
      else if (local(item) === "dataValidation") validations.push(validation(item));
    }
  }
  conditions.sort((a, b) => a.priority - b.priority);
  return [...filters, ...conditions.map(({ line }) => line), ...validations];
}

const local = ({ name = "" }) => name.replace(/^(s|x14|xm):/, "");
const find = (element, name) => element?.children.find((item) => local(item) === name);
const all = (element, name) => element?.children.filter((item) => local(item) === name) ?? [];
const text = (element) => element?.children.map((item) => (typeof item === "string" ? item : text(item))).join("").trim() ?? "";
const cellsOf = (element) => sortRanges((element.attributes.sqref ?? text(find(element, "sqref"))).split(/\s+/)).join(" ");
const isOn = (value) => value === "1" || value === "true";
export const quoted = (...parts) => `"${decode(parts.filter(Boolean).join(": "))}"`;

function compare(operator, first, second) {
  const shown = OPERATORS[operator] ?? operator;
  return operator === "between" || operator === "notBetween" ? `${shown} ${first} and ${second}` : `${shown} ${first}`;
}

function validation(item) {
  const { type = "none", operator = "between", errorStyle, promptTitle, prompt, errorTitle, error, ...rest } = item.attributes;
  const [first, second] = [text(find(item, "formula1")), text(find(item, "formula2"))];
  const kind = VALIDATIONS[type] ?? type;
  let rule = `${kind} ${compare(operator, first, second)}`;
  if (type === "none") rule = "any value";
  else if (type === "list" || type === "custom") rule = `${kind} ${first}`;
  const found = [
    rule,
    type !== "none" && !isOn(rest.allowBlank) && "not blank",
    type === "list" && isOn(rest.showDropDown) && "without a menu",
    type !== "none" && !isOn(rest.showErrorMessage) && "accepts other values",
    errorStyle && errorStyle !== "stop" && `only a ${errorStyle}`,
    (promptTitle || prompt) && `message ${quoted(promptTitle, prompt)}`,
    (errorTitle || error) && `error ${quoted(errorTitle, error)}`,
  ];
  return `[validation ${cellsOf(item)}] ${found.filter(Boolean).join(", ")}`;
}

function conditionsOf(element, styles) {
  const found = [];
  for (const rule of all(element, "cfRule")) {
    const { priority, dxfId, stopIfTrue } = rule.attributes;
    // The newer version of a data bar only says more about one that is already there.
    if (rule.name === "x14:cfRule" && rule.attributes.type === "dataBar") continue;
    const format = styles.describeChange(dxfId === undefined ? find(rule, "dxf") : Number(dxfId));
    const line = [condition(rule), format && `: ${format}`, isOn(stopIfTrue) && ", and stop"].filter(Boolean).join("");
    found.push({ priority: Number(priority ?? 0), line: `[conditional ${cellsOf(element)}] ${line}` });
  }
  return found;
}

function condition(rule) {
  const { type, operator, text: words, rank = "10", percent, bottom, aboveAverage = "1", equalAverage, stdDev, timePeriod } = rule.attributes;
  const formulas = [...all(rule, "formula"), ...all(rule, "f")].map(text);
  if (type in CONDITIONS) return CONDITIONS[type];
  if (type in TEXTS && words) return `${TEXTS[type]} ${words.startsWith('"') ? words : quoted(words)}`;
  switch (type) {
    case "cellIs":
      return `value ${compare(operator, ...formulas)}`;
    case "expression":
    case "containsText":
    case "notContainsText":
    case "beginsWith":
    case "endsWith":
      return `=${formulas[0] ?? ""}`;
    case "top10":
      return `${isOn(bottom) ? "bottom" : "top"} ${rank}${isOn(percent) ? "%" : ""}`;
    case "aboveAverage":
      return `${isOn(aboveAverage) ? "above" : "below"}${isOn(equalAverage) ? " or equal to" : ""} average${stdDev ? ` by ${stdDev} deviations` : ""}`;
    case "timePeriod":
      return `date ${timePeriod}`;
    case "colorScale": {
      const colors = all(find(rule, "colorScale"), "color").map(color);
      return `colors ${limits(find(rule, "colorScale")).map((limit, index) => `${limit} ${colors[index]}`).join(" to ")}`;
    }
    case "dataBar":
      return `bars ${limits(find(rule, "dataBar")).join(" to ")} ${color(find(find(rule, "dataBar"), "color"))}`;
    case "iconSet": {
      const icons = find(rule, "iconSet");
      const reverse = isOn(icons?.attributes.reverse) ? " reversed" : "";
      return `icons ${icons?.attributes.iconSet ?? "3TrafficLights1"}${reverse} from ${limits(icons).join(", ")}`;
    }
    default:
      return type ?? "";
  }
}

// Where each color, bar or icon starts: "min", "percent 50" or "num 10".
const limits = (element) =>
  all(element, "cfvo").map((item) => {
    const { type, val } = item.attributes;
    const value = type === "min" || type === "max" ? "" : (val ?? text(item));
    return `${type}${value === "" ? "" : ` ${value}`}`;
  });

// "[table Sales A1:C9] Region | Price | Total =[Price]*2 (sum)", with the formula and total of each column.
export function tableLines(zip, sheet) {
  const lines = new Map();
  for (const { type, part } of relationships(zip, sheet)) {
    if (type !== "table" || !part || !zip.has(part)) continue;
    const table = readOfficeTree(zip, part);
    const { displayName, name, ref = "", totalsRowCount = "0" } = table.attributes;
    const columns = all(find(table, "tableColumns"), "tableColumn").map((column) => showColumn(column, totalsRowCount !== "0"));
    lines.set(ref, `[table ${displayName ?? name} ${ref}] ${columns.join(" | ")}`);
  }
  return sortRanges([...lines.keys()]).map((ref) => lines.get(ref));
}

function showColumn(column, hasTotals) {
  const { name = "", totalsRowFunction: total = "none", totalsRowLabel: label } = column.attributes;
  const formula = text(find(column, "calculatedColumnFormula"));
  const custom = text(find(column, "totalsRowFormula"));
  const last = custom ? `=${custom}` : total === "none" ? label && quoted(label) : total;
  return `${decode(name)}${formula ? ` =${formula}` : ""}${last && hasTotals ? ` (${last})` : ""}`;
}
