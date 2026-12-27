import { child, section } from "../src/office.js";
import { hasBody, pageLines, propertyLines, Reader, readTree } from "../src/opendocument.js";
import { OpenDocumentFormats } from "../src/opendocument-formats.js";
import { listOfficeParts } from "../src/parts.js";

export default {
  id: "opendocument-text",
  title: "OpenDocument text",
  extensions: ["odt", "ott"],

  matches: (file) => hasBody(file, "office:text"),

  *lines({ zip }) {
    const content = readTree(zip, "content.xml");
    const body = child(child(content, "office:body"), "office:text");
    yield* new Reader(body, { zip }).blocks(body);
    yield* pageLines(zip);
    const formats = new OpenDocumentFormats(zip, content);
    formats.readText(body);
    yield* section("Formats", formats.lines());
    yield* propertyLines(zip);
    yield* listOfficeParts(zip);
  },
};
