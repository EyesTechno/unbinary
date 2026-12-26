// The result of a comparison: what changed in a sentence, the rows and the buttons.
import { escapeUnsafe } from "../src/escape.js";
import { $, make, say } from "./elements.js";
import { t, translateReason, translateTitle } from "./i18n.js";
import { showParts, tellRest } from "./parts.js";
import { Stopped, ask } from "./reader.js";
import { reportCopy, reportPage } from "./report.js";
import { makeRow } from "./rows.js";

const EQUAL_ROWS = 300;
const MOST_SECTIONS = 6;

export function showResult(result, names) {
  if (result.kind === "identical") say(t.identical);
  else if (result.kind === "unreadable") say(tellProblems(result.problems, names));
  else if (result.rows.length === 0) showWithoutRows(result);
  else showRows(result, names);
}

function tellProblems(problems, names) {
  const tell = (problem, index) => t.unreadable(names[index], escapeUnsafe(translateReason(problem)));
  return problems.flatMap((problem, index) => (problem ? [tell(problem, index)] : [])).join(" ");
}

function showWithoutRows(result) {
  const { parts } = result;
  const rest = tellRest(result, false);
  say(parts.length > 0 ? t.sameText : t.sameAll);
  if (rest) $("result").append(make("p", { textContent: rest }));
  if (parts.length > 0) $("result").append(showParts(parts));
}

function showRows(result, names) {
  const { rows, isLast, hasNumbers, parts } = result;
  say(t.changes(result));
  const table = makeTable(hasNumbers);
  const notes = tellNotes(result);
  const report = (write) => makeReport(write, table, hasNumbers, names, [t.changes(result), ...notes]);
  $("result").append(
    ...notes.map((textContent) => make("p", { className: "where", textContent })),
    makeButtons(report, `${names[1].replace(/\.[^.]*$/, "")}-${t.fileEnd}.html`),
    make("h2", { className: "hidden", textContent: t.result }),
    table,
  );
  addRows(table, rows, isLast);
  if (parts.length > 0) $("result").append(showParts(parts));
}

const makeTable = (hasNumbers) =>
  make("div", { className: `diff ${hasNumbers ? "numbered" : ""}`, role: "group", ariaLabel: t.result });

// Where the changes are, and what else the person has to know.
function tellNotes(result) {
  const { sections, tracked } = result;
  const nameOf = (title) => (title ? escapeUnsafe(translateTitle(title)) : t.mainText);
  const list = sections.slice(0, MOST_SECTIONS).map(([title, count]) => `${nameOf(title)} (${count})`);
  if (sections.length > MOST_SECTIONS) list.push(t.others(sections.length - MOST_SECTIONS));
  const notes = [`${t.where}: ${list.join(", ")}`, tellRest(result, true)];
  if (tracked.includes(true)) notes.push(t.hasTracked(tracked));
  return notes.filter(Boolean);
}

// `report` makes the report with the function that it gets.
function makeButtons(report, fileName) {
  const answer = make("span", { role: "status" });
  const onCopy = async () => {
    answer.textContent = (await copy(report(reportCopy))) ? t.copied : t.notCopied;
  };
  const onDownload = () => download(report(reportPage), fileName);
  return make(
    "div",
    { className: "buttons" },
    make("button", { type: "button", textContent: t.copy, onclick: onCopy }),
    make("button", { type: "button", textContent: t.download, onclick: onDownload }),
    answer,
  );
}

// With all the rows, also the ones that the page does not show yet.
async function makeReport(write, table, hasNumbers, names, about) {
  const all = await askAll(table);
  const whole = makeTable(hasNumbers);
  const makeNote = (textContent) => make("div", { className: "gap", textContent });
  whole.append(...all.rows.map((row) => (row.kind === "gap" ? makeNote(t.equal(row.count)) : makeRow(row))));
  if (!all.isLast) whole.append(makeNote(t.cut(all.rows.length)));
  return write(t.reportTitle(...names), about, whole);
}

function addRows(table, rows, isLast) {
  for (const [index, row] of rows.entries()) {
    table.append(row.kind === "gap" ? makeGap(row, rows[index + 1]?.isRepeated) : makeRow(row));
  }
  if (isLast) return;
  const more = make("button", { type: "button", className: "gap", textContent: t.more });
  more.onclick = () =>
    askMore("more", {}, (next) => {
      more.remove();
      const shown = table.children.length;
      addRows(table, next.rows, next.isLast);
      focusOn(table.children[shown]);
    });
  table.append(more);
}

// The lines that are the same are only a button, which shows them. After it comes the title of their section again.
function makeGap({ from, count }, hasTitle) {
  const gap = make("button", { type: "button", className: "gap" });
  const update = () => {
    gap.textContent = `${t.show} ${t.equal(count)}`;
  };
  update();
  gap.onclick = () =>
    askMore("equal", { from, count: Math.min(count, EQUAL_ROWS) }, (rows) => {
      const elements = rows.map(makeRow);
      gap.before(...elements);
      from += rows.length;
      count -= rows.length;
      update();
      if (count === 0) {
        if (hasTitle) gap.nextElementSibling.remove();
        gap.remove();
      }
      focusOn(elements[0]);
    });
  return gap;
}

let asking;

// Asks for more rows. Another question would stop the worker, which has the comparison, so there is only one at a time.
async function askMore(action, values, use) {
  if (asking) return;
  asking = ask(action, values);
  try {
    use(await asking);
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
  } finally {
    asking = undefined;
  }
}

async function askAll(table) {
  while (asking) await asking.catch(() => {});
  // In the meantime, the person can have chosen other files.
  if (!table.isConnected) throw new Stopped("replaced");
  asking = ask("all");
  try {
    return await asking;
  } finally {
    asking = undefined;
  }
}

function focusOn(element) {
  if (!element) return;
  if (!element.matches("button")) element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

async function copy(report) {
  try {
    // Safari only lets a page copy right after a click, so it gets promises and not the texts.
    const part = (type, name) => [type, report.then((parts) => new Blob([parts[name]], { type }))];
    const parts = Object.fromEntries([part("text/plain", "text"), part("text/html", "html")]);
    await navigator.clipboard.write([new ClipboardItem(parts)]);
    return true;
  } catch {
    return false;
  }
}

async function download(report, name) {
  let content;
  try {
    content = await report;
  } catch (error) {
    if (error instanceof Stopped) return;
    throw error;
  }
  const url = URL.createObjectURL(new Blob([content], { type: "text/html" }));
  make("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
