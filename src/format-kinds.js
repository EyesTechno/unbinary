import { onOff } from "./formatting.js";
import { say, word } from "./phrase.js";

// The kinds of format that documents and slides say in the same way, each with what it depends on and its text. Every
// format of file has its own list, with these and its own ones in the order to show them.
export const KINDS = {
  rtl: [["rtl"], ({ rtl }) => (rtl ? say`right to left` : say`left to right`)],
  left: [["left"], ({ left }) => say`indent left ${left}`],
  right: [["right"], ({ right }) => say`indent right ${right}`],
  before: [["before"], ({ before }) => say`space before ${before}`],
  after: [["after"], ({ after }) => say`space after ${after}`],
  line: [["line"], ({ line }) => say`line ${line}`],
  fill: [["fill"], ({ fill }) => (fill === "none" ? say`no fill` : say`fill ${fill}`)],
  next: [["next"], ({ next }) => (next ? say`keep with next` : say`not keep with next`)],
  together: [["together"], ({ together }) => (together ? say`keep lines together` : say`not keep lines together`)],

  size: [["size"], ({ size }) => size],
  bold: onOff("bold", say`bold`, say`not bold`),
  italic: onOff("italic", say`italic`, say`not italic`),
  underline: [
    ["underline"],
    ({ underline }) => (underline === "none" ? say`not underlined` : say`underline ${word(underline)}`),
  ],
  color: [["color"], ({ color }) => say`color ${color}`],
  small: onOff("small caps", say`small caps`, say`not small caps`),
  hidden: onOff("hidden", say`hidden`, say`not hidden`),
  spacing: [["spacing"], ({ spacing }) => say`letter spacing ${spacing}`],
  outlined: onOff("outline", say`outline`, say`not outline`),
  shadow: onOff("shadow", say`shadow`, say`not shadow`),
};
