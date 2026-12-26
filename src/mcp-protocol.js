// The messages of the Model Context Protocol: JSON-RPC 2.0, with one in each line.
// https://modelcontextprotocol.io/specification/2026-07-28

const ERRORS = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603, version: -32022 };

// What a client did wrong, as the protocol says it.
export class ProtocolError extends Error {
  constructor(kind, message, data) {
    super(message);
    this.code = ERRORS[kind];
    this.data = data;
  }

  toJSON() {
    const { code, message, data } = this;
    return { code, message, ...(data && { data }) };
  }
}

export const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

export function parseMessage(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    throw new ProtocolError("parse", "The line is not JSON");
  }
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    throw new ProtocolError("request", "It is not a JSON-RPC 2.0 message");
  }
  return message;
}

// The line of a message. Some clients also end a line at U+2028 and U+2029, which JSON allows inside a text.
export function lineOf(message) {
  const line = JSON.stringify({ jsonrpc: "2.0", ...message });
  return `${line.replace(/[\u2028\u2029]/g, (letter) => `\\u${letter.codePointAt(0).toString(16)}`)}\n`;
}

const LINE_FEED = 10;

// Not with node:readline, because it also splits at characters that JSON allows inside a text. And with events and not
// a loop, because some clients run the server inside their own program and replace the methods of the input. Then a
// loop waits forever after the first message.
export function readLines(input, receive) {
  // The start of a line that is not complete.
  let parts = [];
  const read = (chunk) => {
    let from = 0;
    let end = chunk.indexOf(LINE_FEED);
    while (end !== -1) {
      const line = Buffer.concat([...parts, chunk.subarray(from, end)]).toString();
      parts = [];
      if (line.trim()) receive(line);
      from = end + 1;
      end = chunk.indexOf(LINE_FEED, from);
    }
    parts.push(chunk.subarray(from));
  };
  return new Promise((resolve, reject) => {
    input.on("data", (chunk) => {
      try {
        read(chunk);
      } catch (error) {
        reject(error);
      }
    });
    for (const name of ["end", "close"]) input.once(name, resolve);
    input.once("error", reject);
  });
}
