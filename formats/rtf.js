import { section } from "../src/office.js";
import { PROPERTIES, Reader } from "../src/rtf-reader.js";

export default {
  id: "rtf",
  title: "RTF",
  extensions: ["rtf"],

  matches: ({ bytes }) => bytes.toString("latin1", 0, 5) === "{\\rtf",

  *lines({ bytes }) {
    const reader = new Reader(bytes);
    reader.read();
    yield* reader.body.lines;
    for (const [title, lines] of reader.pageParts) yield* section(title, lines);
    const properties = Object.entries(PROPERTIES).map(([key, title]) => [title, (reader.properties[key] ?? "").trim()]);
    yield* section(
      "Properties",
      properties.filter(([, value]) => value !== "").map((property) => property.join(": ")),
    );
  },
};
