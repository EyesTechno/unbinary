import { child, listParts } from "../src/office.js";
import { hasBody, pageLines, propertyLines, Reader, readTree } from "../src/opendocument.js";

export default {
  id: "opendocument-text",
  title: "OpenDocument text",
  extensions: ["odt", "ott"],

  matches: (file) => hasBody(file, "office:text"),

  *lines({ zip }) {
    const body = child(child(readTree(zip, "content.xml"), "office:body"), "office:text");
    yield* new Reader(body).blocks(body);
    yield* pageLines(zip);
    yield* propertyLines(zip);
    yield* listParts(zip);
  },
};
