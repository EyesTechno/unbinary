// Joins the pieces of a text with several formats, without the reading aids of Japanese text.
export class RichText {
  text = "";
  #inText = false;
  #inPhonetic = false;

  add({ open, close, text }) {
    if (open === "s:rPh") this.#inPhonetic = true;
    else if (close === "s:rPh") this.#inPhonetic = false;
    else if (open === "s:t") this.#inText = true;
    else if (close === "s:t") this.#inText = false;
    else if (text && this.#inText && !this.#inPhonetic) this.text += text;
  }
}
