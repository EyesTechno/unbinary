import { isZip, relationships } from "../src/office.js";
import { listParts } from "../src/parts.js";

const EMPTY = "PK\x05\x06";

// Its id has to be the last one of all the formats that are ZIP files inside, because the first that matches is used.
export default {
  id: "zip",
  title: "ZIP",
  extensions: ["zip", "jar", "war", "ear", "aar", "apk", "whl", "nupkg", "vsix", "xpi"],

  matches(file) {
    if (file.bytes.toString("latin1", 0, 4) === EMPTY) return true;
    // A document of Office that gets here is damaged, and the reason says more than the list.
    return isZip(file) && !relationships(file.zip, "").some(({ type }) => type === "officeDocument");
  },

  *lines({ zip }) {
    for (const line of listParts(zip)) {
      if (line) yield line;
    }
  },
};
