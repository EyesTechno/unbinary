import { Unreadable } from "./limits.js";

class TooLarge extends Unreadable {}

// Without a damaged part, the rest can still be shown. The limits are for the whole file.
export function isDamage(error) {
  return (error instanceof Unreadable && !(error instanceof TooLarge)) || error instanceof RangeError;
}

export const damaged = () => new Unreadable("the PDF is damaged");
export const tooLarge = () => new TooLarge("its content is too large once unpacked");
export const tooMuchText = () => new TooLarge("it has too much text");
