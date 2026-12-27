// What the text shows in the place of a number of page. Programs count them again when the text moves, so one new
// paragraph can change all the ones of the table of contents.
export const PAGE_NUMBER = "[number]";

const FIELD = /^\s*(page|numpages|sectionpages|pageref)\b/i;
const NUMBER = /^\s*(\d+|[ivxlcdm]+)\s*$/i;

// If the code of a field, such as "PAGEREF _Toc123 \h", gives a number of page.
export const isPageField = (code) => FIELD.test(code);
// The result can also be an error, or empty, and then it has to be seen.
export const isPageNumber = (text) => NUMBER.test(text);

// The last number of a line in a table of contents that has no fields, after a tab.
export const withoutPageNumber = (line) => line.replace(/\t(\d+|[ivxlcdm]+)$/i, `\t${PAGE_NUMBER}`);
