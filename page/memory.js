// A browser does not say how much memory a page has left, and closes the page if it takes too much. A small file can say
// that thousands of its parts are the same long text, so this counts all the text that is made from the bytes of a file.
// The most that a real file needed in the tests was 110 million letters.
import { Unreadable } from "../src/limits.js";

const MOST_LETTERS = 500_000_000;
const REASON = "it needs too much memory";
let letters = 0;

export function count(text) {
  letters += text.length;
  if (letters > MOST_LETTERS) throw new Unreadable(REASON);
  return text;
}

// Runs a function with all the memory. If it took too much, that is the reason, whatever the function made of it.
export function withMemory(run) {
  letters = 0;
  let result;
  try {
    result = run();
  } catch (error) {
    if (letters <= MOST_LETTERS) throw error;
  }
  if (letters > MOST_LETTERS) throw new Unreadable(REASON);
  return result;
}
