import { NAMES } from "./pdf-glyphs.js";

// "uni00E9" or "uni00660069", with four digits for each letter, and "u1F600", with up to six for one.
const SEVERAL_CODES = /^uni((?:[\dA-F]{4})+)$/;
const ONE_CODE = /^u([\dA-F]{4,6})$/;
const LAST_CODE = 0x10ffff;

// The letters that the name of a glyph means, such as "eacute", "uni00E9" or "f_i".
export function lettersOfName(name) {
  const base = name.split(".")[0];
  const known = NAMES.get(base);
  if (known) return known;
  const codes = SEVERAL_CODES.exec(base)?.[1].match(/.{4}/g) ?? ONE_CODE.exec(base)?.slice(1);
  if (codes) return codes.map((code) => String.fromCodePoint(Math.min(LAST_CODE, Number.parseInt(code, 16)))).join("");
  if (!base.includes("_")) return undefined;
  const parts = base.split("_").map(lettersOfName);
  return parts.every(Boolean) ? parts.join("") : undefined;
}

// The fonts of dots that TeX makes call each letter "a" and its code, which for these is the one of ASCII.
export function letterOfTex(name, code) {
  const letter = String.fromCharCode(code);
  return name === `a${code}` && /[\w!()*+,./:;=?@[\]-]/.test(letter) ? letter : undefined;
}
