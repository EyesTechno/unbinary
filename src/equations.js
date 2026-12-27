// The equations of Office in one line, as people write them with a keyboard: (a+b)/2, x^2, √(x). Without the signs
// that are only a shape on the page, 1/2 would look like 12.
import { child } from "./office.js";

const HAT = "\u0302";
const LINE_ABOVE = "\u0305";
const LINE_BELOW = "\u0332";

// Each one gets a function that gives the text of one of its parts, such as "m:num", and one for its settings.
const SHAPES = {
  "m:f": (part, setting) => {
    // Without the line, it is not a division, but one thing on top of another.
    const line = setting("m:type", "bar") === "noBar" ? "¦" : "/";
    return `${group(part("m:num"))}${line}${group(part("m:den"))}`;
  },
  "m:sSup": (part) => `${group(part("m:e"))}^${group(part("m:sup"))}`,
  "m:sSub": (part) => `${group(part("m:e"))}_${group(part("m:sub"))}`,
  "m:sSubSup": (part) => `${group(part("m:e"))}_${group(part("m:sub"))}^${group(part("m:sup"))}`,
  "m:sPre": (part) => `${limits(part)}${group(part("m:e"))}`,
  "m:rad": (part) => {
    const degree = part("m:deg");
    return `√${degree && `[${degree}]`}(${part("m:e")})`;
  },
  "m:acc": (part, setting) => withAccent(part("m:e"), setting("m:chr", HAT)),
  "m:bar": (part, setting) => withAccent(part("m:e"), setting("m:pos", "bot") === "top" ? LINE_ABOVE : LINE_BELOW),
  "m:nary": (part, setting) => `${setting("m:chr", "∫")}${limits(part)} ${part("m:e")}`,
  "m:d": (part, setting) => {
    const inside = part("m:e", setting("m:sepChr", "|"));
    return `${setting("m:begChr", "(")}${inside}${setting("m:endChr", ")")}`;
  },
  "m:func": (part) => `${part("m:fName")} ${part("m:e")}`,
  "m:limLow": (part) => `${part("m:e")}_${group(part("m:lim"))}`,
  "m:limUpp": (part) => `${part("m:e")}^${group(part("m:lim"))}`,
  "m:eqArr": (part) => part("m:e", "; "),
  "m:m": (part) => `[${part("m:mr", "; ")}]`,
  "m:mr": (part) => part("m:e", ", "),
};

export const isEquation = (name) => Object.hasOwn(SHAPES, name);

// `show` gives the text of an element.
export function equation(element, show) {
  // The rows of a matrix are parts with a shape of their own.
  const showPart = (item) => (isEquation(item.name) ? equation(item, show) : show(item));
  const part = (name, between = "") =>
    element.children
      .filter((item) => item.name === name)
      .map(showPart)
      .join(between);
  // Without the element, the setting has its usual value. With an empty one, there is no sign.
  const setting = (name, usual) => {
    const found = child(child(element, `${element.name}Pr`), name);
    return found ? (found.attributes["m:val"] ?? "") : usual;
  };
  return SHAPES[element.name](part, setting);
}

function limits(part) {
  const low = part("m:sub");
  const high = part("m:sup");
  return `${low && `_${group(low)}`}${high && `^${group(high)}`}`;
}

// The sign goes over the character before it, so for more than one they go in brackets: x̂, (AB)⃗.
function withAccent(text, accent) {
  if (text === "" || accent === "") return text;
  const isOneCharacter = /^.\p{M}*$/u.test(text);
  return (isOneCharacter ? text : `(${text})`) + accent;
}

// In brackets if it has more than a number, a name or something that is in brackets already.
function group(text) {
  return /^(?:[\p{L}\p{M}]+|[\p{N}.,]+|[^\p{L}\p{N}]|\([^()]*\)|\[[^[\]]*\])?$/u.test(text) ? text : `(${text})`;
}
