import assert from "node:assert/strict";
import { test } from "node:test";
import { Formatting } from "../src/formatting.js";

test("leaves out the formats if they are too many, so the text can still be shown", () => {
  const linesOf = (count) => {
    const found = new Formatting({ paragraph: [], text: ["bold"], everywhere: [] });
    const formats = ["bold", "not bold", "half bold"].map((bold) => ({ own: { bold }, style: () => undefined }));
    const pieces = formats.map((format) => [{ text: "word", format }]);
    for (let index = 0; index < count; index++)
      found.add({ group: "", own: {}, style: () => undefined, pieces: pieces[index % 3] });
    found.end();
    return found.sections().flatMap(({ lines }) => lines.map(String));
  };
  assert.deepEqual(linesOf(4), ['"word": bold', '"word": not bold', '"word": half bold', '"word": bold']);
  assert.deepEqual(linesOf(200_001), ["(not shown: there are too many)"]);
});
