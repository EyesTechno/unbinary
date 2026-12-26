// The characters of 0x80 to 0x9f in Windows-1252.
const WINDOWS_1252 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";

// The same as TextDecoder. Some versions of Node read Windows-1252 as ISO-8859-1, which has no quotes or dashes.
export class Decoder {
  #decoder;

  constructor(encoding, options) {
    this.#decoder = new TextDecoder(encoding, options);
  }

  decode(bytes) {
    const text = this.#decoder.decode(bytes);
    if (this.#decoder.encoding !== "windows-1252") return text;
    return text.replace(/[\x80-\x9f]/g, (character) => WINDOWS_1252[character.charCodeAt(0) - 0x80]);
  }
}
