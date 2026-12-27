// HYPERLINK "https://example.com/terms" \l "payment" \t "_blank"
const LINK = /^\s*HYPERLINK\s+(?:\\[hn]\s+)*"([^"]*)"/i;
const PLACE = /\\l\s+"([^"]*)"/i;

// Where the link of a field of Word goes, or undefined for the ones to a place in the same document, which only have
// the place.
export function linkOf(code) {
  const found = LINK.exec(code);
  if (!found?.[1]) return undefined;
  const place = PLACE.exec(code.slice(found[0].length))?.[1];
  return withPlace(found[1].replaceAll("\\\\", "\\"), place);
}

// Word keeps the place inside a page apart from its address.
export const withPlace = (url, place) => (place ? `${url}#${place}` : url);
