import { escapeUnsafe } from "../src/escape.js";
import { $, make, say } from "./elements.js";
import { NAMES, isEmbedded, lang, setLang, t } from "./i18n.js";
import { Stopped, ask, start, stop } from "./reader.js";
import { showResult } from "./result.js";

// Files with fewer milliseconds than this between them were copied or downloaded together.
const TOGETHER = 2000;
const SIDES = ["before", "after"];
// The names of the examples in each language.
const EXAMPLES = {
  en: { word: "agreement-v#.docx", excel: "budget-v#.xlsx", pdf: "travel-rules-v#.pdf" },
  es: { word: "contrato-v#.docx", excel: "presupuesto-v#.xlsx", pdf: "normas-de-viaje-v#.pdf" },
};

const files = { before: undefined, after: undefined };
let example;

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
  if (list.length > 2) {
    say(t.twoAtMost);
    return;
  }
  if (list.length === 2) [files.before, files.after] = isOrdered(...list) ? list : list.reverse();
  else files[side ?? SIDES.find((name) => !files[name]) ?? "after"] = list[0];
  compare();
}

// The one that was saved first is the old one. If they were copied or downloaded together, by name.
function isOrdered(first, second) {
  const time = first.content.lastModified - second.content.lastModified;
  if (Math.abs(time) > TOGETHER) return time < 0;
  return first.name.localeCompare(second.name, "en", { numeric: true }) <= 0;
}

const fromDisk = (list) => [...list].map((file) => ({ name: file.name, content: file, isSaved: true }));

const loadExamples = () => import("./examples.js").catch(() => ({}));

async function showExample(kind) {
  const { default: examples } = await loadExamples();
  if (!examples) {
    say(t.stopped.load);
    return;
  }
  SIDES.forEach((side, index) => {
    const name = EXAMPLES[lang][kind].replace("#", index + 1);
    const bytes = Uint8Array.from(atob(examples[`${lang}/${name}`]), (letter) => letter.charCodeAt(0));
    files[side] = { name, content: new File([bytes], name) };
  });
  example = kind;
  compare();
}

async function compare() {
  showFiles();
  $("result").replaceChildren();
  const missing = SIDES.find((side) => !files[side]);
  if (missing) {
    stop("replaced");
    say(t.oneMore[missing]);
    return;
  }
  const names = SIDES.map((side) => escapeUnsafe(files[side].name));
  $("cancel").hidden = false;
  say(t.reading(names[0]));
  const question = { files: SIDES.map((side) => files[side].content), phrases: t.phrases };
  const tell = ({ step, index }) => say(step === "read" ? t.reading(names[index]) : t.comparing);
  try {
    showResult(await ask("compare", question, tell), names);
    // The person can already be somewhere else, for example in another field.
    if (document.activeElement.matches("body, #files *, #examples *, #progress *")) {
      $("status").focus({ preventScroll: true });
    }
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    if (error.message === "replaced") return;
    say(t.stopped[error.message]);
  }
  $("cancel").hidden = true;
}

// Start

function showTexts() {
  document.documentElement.lang = lang;
  document.title = t.pageTitle;
  for (const element of document.querySelectorAll("[data-text]")) element.textContent = t[element.dataset.text];
  $("swap").textContent = "⇄";
  $("swap").ariaLabel = t.swap;
  $("swap").title = t.swap;
  $("lang").ariaLabel = t.language;
  $("about").replaceChildren(...t.about.map(makeAbout));
  showFiles();
}

function makeAbout([title, lines]) {
  const items = lines.map((line) => make("li", { textContent: line }));
  return make("details", {}, make("summary", { textContent: title }), make("ul", {}, ...items));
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

const makeOption = ([value, textContent]) =>
  make("option", { value, textContent, lang: value, selected: value === lang });
$("lang").append(...Object.entries(NAMES).map(makeOption));
$("lang").onchange = ({ target }) => {
  setLang(target.value);
  // The address of the page in that language, so that a link to it opens the same.
  history.replaceState(null, "", new URL(lang === "en" ? ".." : `../${lang}/`, import.meta.url));
  showTexts();
  if (example) showExample(example);
  else if (files.before || files.after) compare();
};
document.documentElement.classList.toggle("embed", isEmbedded);
showTexts();
start();
// To have them without a connection.
loadExamples();
