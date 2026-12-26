import { escapeUnsafe } from "../src/escape.js";
import { NAMES, lang, setLang, t, translateReason, translateTitle } from "./i18n.js";
import { Stopped, ask, start, stop } from "./reader.js";
import { reportCopy, reportPage } from "./report.js";

const EQUAL_ROWS = 300;
const MOST_SECTIONS = 6;
const MOST_PARTS = 200;
// Milliseconds.
const TOGETHER = 2000;
const SIDES = ["before", "after"];
// The names of the examples in each language.
const EXAMPLES = { en: { word: "agreement-v#.docx", excel: "budget-v#.xlsx", pdf: "travel-rules-v#.pdf" }, es: { word: "contrato-v#.docx", excel: "presupuesto-v#.xlsx", pdf: "normas-de-viaje-v#.pdf" } };

const $ = (id) => document.getElementById(id);
const files = { before: undefined, after: undefined };
let example;

function make(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children.filter((child) => child !== undefined));
  return element;
}

const say = (text) => ($("status").textContent = text);

// Files

function showFiles() {
  for (const side of SIDES) {
    const slot = $(side).parentElement;
    const file = files[side];
    slot.classList.toggle("full", Boolean(file));
    const name = slot.querySelector(".name");
    name.replaceChildren(file ? escapeUnsafe(file.name) : t.choose);
    if (file?.isSaved) name.append(make("small", { textContent: t.saved(new Date(file.content.lastModified)) }));
  }
  $("swap").hidden = !files.before || !files.after;
}

// Puts one or two files where they go, and compares them if there are two.
function add(list, side) {
  example = undefined;
  if (list.length > 2) return say(t.twoAtMost);
  if (list.length === 2) {
    // The one that was saved first is the old one. If they were copied or downloaded together, by name.
    const time = list[0].content.lastModified - list[1].content.lastModified;
    const isOrdered = Math.abs(time) > TOGETHER ? time < 0 : list[0].name.localeCompare(list[1].name, "en", { numeric: true }) <= 0;
    if (!isOrdered) list.reverse();
    [files.before, files.after] = list;
  } else files[side ?? SIDES.find((name) => !files[name]) ?? "after"] = list[0];
  return compare();
}

const fromDisk = (list) => [...list].map((file) => ({ name: file.name, content: file, isSaved: true }));

const loadExamples = () => import("./examples.js").catch(() => ({}));

async function showExample(kind) {
  const { default: examples } = await loadExamples();
  if (!examples) return say(t.stopped.load);
  SIDES.forEach((side, index) => {
    const name = EXAMPLES[lang][kind].replace("#", index + 1);
    const bytes = Uint8Array.from(atob(examples[`${lang}/${name}`]), (letter) => letter.charCodeAt(0));
    files[side] = { name, content: new File([bytes], name) };
  });
  example = kind;
  return compare();
}

async function compare() {
  showFiles();
  $("result").replaceChildren();
  const missing = SIDES.find((side) => !files[side]);
  if (missing) {
    stop("replaced");
    return say(t.oneMore[missing]);
  }
  const names = SIDES.map((side) => escapeUnsafe(files[side].name));
  $("cancel").hidden = false;
  say(t.reading(names[0]));
  try {
    const result = await ask("compare", { files: SIDES.map((side) => files[side].content) }, ({ step, index }) =>
      say(step === "read" ? t.reading(names[index]) : t.comparing),
    );
    show(result, names);
    // The person can already be somewhere else, for example in another field.
    if (document.activeElement.matches("body, #files *, #examples *, #progress *")) $("status").focus({ preventScroll: true });
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    if (error.message === "replaced") return;
    say(t.stopped[error.message]);
  }
  $("cancel").hidden = true;
}

// Results

function show(result, names) {
  if (result.kind === "identical") return say(t.identical);
  if (result.kind === "unreadable") {
    const problems = result.problems.flatMap((problem, index) => (problem ? [t.unreadable(names[index], escapeUnsafe(translateReason(problem)))] : []));
    return say(problems.join(" "));
  }
  const { rows, isLast, hasNumbers, sections, parts } = result;
  if (rows.length === 0) {
    say(parts.length > 0 ? t.sameText : t.sameAll);
    if (parts.length > 0) $("result").append(showParts(parts, true));
    return undefined;
  }
  say(t.changes(result));
  const list = sections.slice(0, MOST_SECTIONS).map(([title, count]) => `${title ? escapeUnsafe(translateTitle(title)) : t.mainText} (${count})`);
  if (sections.length > MOST_SECTIONS) list.push(t.others(sections.length - MOST_SECTIONS));
  const answer = make("span", { role: "status" });
  const makeTable = () => make("div", { className: `diff ${hasNumbers ? "numbered" : ""}`, role: "group", ariaLabel: t.result });
  const table = makeTable();
  const where = `${t.where}: ${list.join(", ")}`;
  // All the rows, also the ones that the page does not show yet.
  const report = async (write) => {
    const all = await askAll(table);
    const whole = makeTable();
    whole.append(...all.rows.map((row) => (row.kind === "gap" ? make("div", { className: "gap", textContent: t.equal(row.count) }) : makeRow(row))));
    if (!all.isLast) whole.append(make("div", { className: "gap", textContent: t.cut(all.rows.length) }));
    return write(t.reportTitle(...names), [t.changes(result), where], whole);
  };
  $("result").append(
    make("p", { className: "where", textContent: where }),
    make(
      "div",
      { className: "buttons" },
      make("button", { type: "button", textContent: t.copy, onclick: async () => (answer.textContent = (await copy(report(reportCopy))) ? t.copied : t.notCopied) }),
      make("button", { type: "button", textContent: t.download, onclick: () => download(report(reportPage), `${names[1].replace(/\.[^.]*$/, "")} - ${t.fileEnd}.html`) }),
      answer,
    ),
    make("h2", { className: "hidden", textContent: t.result }),
    table,
  );
  addRows(table, rows, isLast);
  if (parts.length > 0) $("result").append(showParts(parts, false));
  return undefined;
}

function addRows(table, rows, isLast) {
  rows.forEach((row, index) => table.append(row.kind === "gap" ? makeGap(row, rows[index + 1]?.isRepeated) : makeRow(row)));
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

// If one of these changes, nobody could see what is different.
const showCodes = (text) => text.replace(/[\u00a0\u00ad\u200b-\u200f\u2060]/g, (letter) => `\\u{${letter.charCodeAt(0).toString(16)}}`);

function makeRow({ kind, number, count, isUp, pieces, hidden }) {
  if (kind === "arrived") return make("div", { className: `row place ${isUp ? "up" : "down"}`, textContent: t.arrived(isUp) });
  if (kind === "left") {
    const text = escapeUnsafe(pieces.map(([piece]) => piece).join(""));
    return make("div", { className: `row place ${isUp ? "up" : "down"}` }, `${t.left(count, isUp)}: `, make("q", { dir: "auto", textContent: text }));
  }
  const isTitle = kind === "title";
  const row = make(isTitle ? "h3" : "div", { className: `row ${kind}`, dir: "auto" });
  if (["removed", "added", "moved"].includes(kind)) row.append(make("span", { className: "hidden", dir: "ltr", textContent: t[kind] }));
  if (number) row.append(make("span", { className: "number", dir: "ltr" }, make("span", { className: "hidden", textContent: `${t.row} ` }), String(number), make("span", { className: "hidden", textContent: ": " })));
  if (isTitle) row.append(escapeUnsafe(translateTitle(pieces[0][0])));
  else {
    // The title of a section that is new, was removed or has another name.
    const isSection = kind !== "same" && pieces[0]?.[0].startsWith("== ");
    if (isSection) {
      row.classList.add("section");
      const [[first, isChanged], ...others] = pieces;
      pieces = [[others.length > 0 ? first.slice(3) : translateTitle(first), isChanged], ...others];
    }
    for (const [text, isChanged] of pieces) {
      if (isChanged) row.append(make(kind === "removed" ? "del" : "ins", { textContent: showCodes(escapeUnsafe(text)) }));
      else row.append(escapeUnsafe(text));
    }
  }
  if (hidden > 0) row.append(make("span", { className: "rest", textContent: t.rest(hidden) }));
  return row;
}

// The lines that are the same are only a button, which shows them. After it comes the title of their section again.
function makeGap({ from, count }, hasTitle) {
  const gap = make("button", { type: "button", className: "gap" });
  const update = () => (gap.textContent = `${t.show} ${t.equal(count)}`);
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

function showParts(parts, isOpen) {
  // The pages of a PDF are numbers.
  const isPages = typeof parts[0].name === "number";
  const items = parts.slice(0, MOST_PARTS).map(({ name, kind }) => {
    if (isPages) return make("li", { textContent: t.page(name) + t.partKinds[kind] });
    const [, about] = t.partNames.find(([pattern]) => pattern.test(name)) ?? [];
    return make("li", {}, make("code", { textContent: escapeUnsafe(name) }), `${about ? `: ${about}` : ""}${t.partKinds[kind]}`);
  });
  if (parts.length > MOST_PARTS) items.push(make("li", { textContent: t.others(parts.length - MOST_PARTS) }));
  return make(
    "details",
    { open: isOpen },
    make("summary", { textContent: (isPages ? t.pagesTitle : t.partsTitle)(parts.length) }),
    make("p", { textContent: isPages ? t.pagesText : t.partsText }),
    make("ul", { className: "parts" }, ...items),
  );
}

async function copy(report) {
  try {
    // Safari only lets a page copy right after a click, so it gets promises and not the texts.
    const part = (type, name) => [type, report.then((parts) => new Blob([parts[name]], { type }))];
    await navigator.clipboard.write([new ClipboardItem(Object.fromEntries([part("text/plain", "text"), part("text/html", "html")]))]);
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

// Start

function showTexts() {
  document.documentElement.lang = lang;
  document.title = t.pageTitle;
  for (const element of document.querySelectorAll("[data-text]")) element.textContent = t[element.dataset.text];
  $("swap").textContent = "⇄";
  $("swap").ariaLabel = $("swap").title = t.swap;
  $("lang").ariaLabel = t.language;
  $("about").replaceChildren(
    ...t.about.map(([title, lines]) =>
      make("details", {}, make("summary", { textContent: title }), make("ul", {}, ...lines.map((line) => make("li", { textContent: line })))),
    ),
  );
  showFiles();
}

for (const side of SIDES) {
  $(side).onchange = ({ target }) => {
    const chosen = fromDisk(target.files);
    // So that choosing the same file again also counts, for example after a change.
    target.value = "";
    if (chosen.length > 0) add(chosen, side);
  };
}
$("swap").onclick = () => {
  [files.before, files.after] = [files.after, files.before];
  compare();
};
$("word").onclick = () => showExample("word");
$("excel").onclick = () => showExample("excel");
$("pdf").onclick = () => showExample("pdf");
$("cancel").onclick = () => stop("cancelled");

const slotOf = (target) => target.closest?.(".slot");
const markSlot = (slot) => {
  for (const one of document.querySelectorAll(".slot")) one.classList.toggle("over", one === slot);
};
addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  markSlot(slotOf(event.target));
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) markSlot();
});
addEventListener("drop", (event) => {
  markSlot();
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  if ([...event.dataTransfer.items].some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
    say(t.folder);
    return;
  }
  const dropped = fromDisk(event.dataTransfer.files);
  if (dropped.length > 0) add(dropped, slotOf(event.target)?.querySelector("input").id);
});
addEventListener("paste", (event) => {
  const side = slotOf(document.activeElement)?.querySelector("input").id;
  const pasted = fromDisk(event.clipboardData.files);
  const text = event.clipboardData.getData("text/plain");
  if (pasted.length > 0) add(pasted, side);
  else if (text) add([{ name: t.pasted, content: new File([text], "text") }], side);
});

$("lang").append(...Object.entries(NAMES).map(([value, textContent]) => make("option", { value, textContent, lang: value, selected: value === lang })));
$("lang").onchange = ({ target }) => {
  setLang(target.value);
  showTexts();
  if (example) showExample(example);
  else if (files.before || files.after) compare();
};
showTexts();
start();
// To have them without a connection.
loadExamples();
