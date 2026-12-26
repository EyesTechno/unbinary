// To sort by a text or a phrase, always in the same way: without the rules of any language.
export function compareTexts(one, other) {
  const [first, second] = [String(one), String(other)];
  if (first < second) return -1;
  return first > second ? 1 : 0;
}
