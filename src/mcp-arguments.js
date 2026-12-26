import { Refused } from "./mcp-folders.js";
import { isObject } from "./mcp-protocol.js";

// Checks what the client sent for a tool, by the schema of its arguments. Returns the values with the ones that are
// missing, or throws the first problem.
export function readArguments(values, properties, required) {
  if (!isObject(values)) throw new Refused("The arguments are not an object.");
  for (const name of required) {
    if (values[name] === undefined) throw new Refused(`${name} is missing.`);
  }
  for (const [name, value] of Object.entries(values)) {
    if (!Object.hasOwn(properties, name)) {
      throw new Refused(`There is no argument ${name}. There are ${Object.keys(properties).join(", ")}.`);
    }
    const problem = problemOf(value, properties[name]);
    if (problem) throw new Refused(`${name} ${problem}.`);
  }
  const defaults = Object.entries(properties).filter(([, property]) => property.default !== undefined);
  return { ...Object.fromEntries(defaults.map(([name, property]) => [name, property.default])), ...values };
}

function problemOf(value, { type, minimum = -Infinity, maximum = Infinity, minLength = 0, maxLength = Infinity }) {
  const isRight = type === "integer" ? Number.isSafeInteger(value) : typeof value === type;
  if (!isRight) return `has to be of type ${type}`;
  if (type === "integer" && (value < minimum || value > maximum)) {
    return `has to be ${maximum === Infinity ? `${minimum} or more` : `from ${minimum} to ${maximum}`}`;
  }
  if (type === "string" && (value.length < minLength || value.length > maxLength)) return "is empty or too long";
  return undefined;
}
