// What the formats of spreadsheets have in common.

export function columnName(number) {
  let name = "";
  for (let left = number; left > 0; left = Math.floor((left - 1) / 26)) {
    name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  }
  return name;
}

export const emptyRows = (count) => `(${count} empty ${count === 1 ? "row" : "rows"})`;

// Text that could be taken for something else goes in quotes.
export function quoteText(text) {
  if (text === "") return "";
  const isPlain = /^[^\s="#{][^]*$/.test(text) && !/\s$/.test(text) && Number.isNaN(Number(text));
  return isPlain && !/^(TRUE|FALSE|-?\d+[-:]\d.*)$/.test(text) ? text : `"${text}"`;
}
