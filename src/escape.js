// Control characters could change what the terminal shows, and so could the ones that change the direction of text.
const UNSAFE = /[\0-\x08\x0a-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ufeff]/g;
const SHORT = { "\n": "\\n", "\r": "\\r" };

export const escapeUnsafe = (text) =>
  text.replace(UNSAFE, (character) => SHORT[character] ?? `\\u{${character.codePointAt(0).toString(16)}}`);
