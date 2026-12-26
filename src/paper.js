import { say } from "./phrase.js";

// Names of paper, by width and height in centimeters.
const PAPERS = { "21 29.7": "A4", "29.7 42": "A3", "14.8 21": "A5", "21.59 27.94": "Letter", "21.59 35.56": "Legal", "18.2 25.7": "B5" };

// Programs do not agree in the last tenth of a millimeter of a paper.
export function paper(width, height) {
  for (const [size, name] of Object.entries(PAPERS)) {
    const [short, long] = size.split(" ").map(Number);
    const isNear = (a, b) => Math.abs(a - b) < 0.05;
    if (isNear(width, short) && isNear(height, long)) return name;
    if (isNear(width, long) && isNear(height, short)) return say`${name} landscape`;
  }
  return `${width} × ${height} cm`;
}
