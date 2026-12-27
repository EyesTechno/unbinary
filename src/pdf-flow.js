// Puts the pages of a PDF together if their text goes on from one to the next, as in a report. Then a paragraph that
// moves to another page is still in the same place of the text.
import { markMargins } from "./pdf-margins.js";
import { joinLines } from "./pdf-paragraphs.js";

// `pages` has { lines, isWide } for each page, with the lines as { text, place }. Returns { header, footer, parts },
// where each part is { texts, from, to } with the numbers of its first and its last page. The header and the footer are
// only the ones of pages that go together. In the others, they stay with their page.
export function joinPages(pages) {
  const marked = markMargins(pages.map(({ lines }) => lines));
  // The pages of slides are wide, and their text never goes on in the next one.
  const apart = new Set([...pages.keys()].filter((page) => pages[page].isWide));
  const paragraphs = joinLines(marked, apart);
  const parts = runsOf(pages, apart).flatMap(([from, to]) => {
    const own = paragraphs.filter(({ page, lines }) => from <= page && page <= to && lines > 1);
    // Forms, bills and labels have less than one paragraph on each page, and there the pages say more.
    if (from < to && own.length > to - from) return [{ from, to }];
    return pages.slice(from, to + 1).map((_, index) => ({ from: from + index, to: from + index }));
  });
  const joined = parts.filter(({ from, to }) => from < to).flatMap(({ from, to }) => marked.slice(from, to + 1));
  return {
    header: edgeTexts(joined, "header"),
    footer: edgeTexts(joined, "footer"),
    parts: parts.map(({ from, to }) => {
      const own = paragraphs.filter(({ page, edge }) => from <= page && page <= to && (from === to || !edge));
      return { from, to, texts: own.map(({ text }) => text) };
    }),
  };
}

// The first and the last of the pages that go together. The ones that are apart go alone.
function runsOf(pages, apart) {
  const runs = [];
  for (const page of pages.keys()) {
    if (page > 0 && !apart.has(page) && !apart.has(page - 1)) runs.at(-1)[1] = page;
    else runs.push([page, page]);
  }
  return runs;
}

// What one edge of the pages says, each text once.
function edgeTexts(pages, edge) {
  const found = pages.map((lines) => lines.filter((line) => line.edge === edge).map(({ text }) => text));
  const without = found.filter((texts) => texts.length === 0).length;
  const texts = [...new Set(found.flat())];
  return texts.length > 0 && without > 0 ? [...texts, `(not on ${without} of the pages)`] : texts;
}
