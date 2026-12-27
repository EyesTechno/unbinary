// Joins the pieces of a text with several formats, without the reading aids of Japanese text.
export class RichText {
  text = "";
  #inText = false;
  #inPhonetic = false;

  add({ open, close, text }) {
    const name = open ?? close;
    const isOpen = open !== undefined;
    if (name === "s:rPh") this.#inPhonetic = isOpen;
    else if (name === "s:t") this.#inText = isOpen;
    else if (text && this.#inText && !this.#inPhonetic) this.text += text;
  }
}
