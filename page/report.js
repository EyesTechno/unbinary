// The result as a page of its own, to keep it or to send it to somebody, and as text for the clipboard.
import { t } from "./i18n.js";

// Word and mail programs only take colors that are in each element, and not the ones of a style sheet.
const COLORS = { removed: "#fdecea", added: "#e5f6ec", moved: "#e6effd", place: "#e6effd" };
const WORDS = { removed: "#f7b9b1", added: "#9fdfb8", moved: "#b4cffa" };
const SIGNS = { removed: "−", added: "+", up: "↑", down: "↓" };

const escape = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const classOf = (row, classes) => Object.keys(classes).find((name) => row.classList.contains(name));

// A file with everything that it needs, which cannot run or load anything. The rows are the elements of the page, so
// the browser writes the text of the files as text.
export function reportPage(title, about, table) {
  const styles = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((rule) => rule.cssText);
  return `<!DOCTYPE html>
<html lang="${document.documentElement.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(title)}</title>
<style>
${styles.join("\n")}
main h1 { font-size: 28px; }
</style>
</head>
<body>
<main>
<h1>${escape(title)}</h1>
${about.map((text) => `<p>${escape(text)}</p>\n`).join("")}${table.outerHTML}
<footer><p>${escape(t.madeWith)} https://eyestechno.github.io/unbinary/</p></footer>
</main>
</body>
</html>
`;
}

// The same for the clipboard: { html, text }.
export function reportCopy(title, about, table) {
  const html = [`<p><b>${escape(title)}</b></p>`];
  const text = [title];
  for (const line of about) {
    html.push(`<p>${escape(line)}</p>`);
    text.push(line);
  }
  text.push("");
  for (const row of table.children) {
    text.push(row.textContent);
    const color = COLORS[classOf(row, COLORS)];
    const words = WORDS[classOf(row, WORDS)];
    const sign = SIGNS[classOf(row, SIGNS)];
    const copy = row.cloneNode(true);
    // The sign says the same as the word that is only for screen readers.
    for (const element of copy.querySelectorAll(".hidden")) {
      if (sign || element.closest(".number, u, s")) element.remove();
    }
    const write = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return escape(node.textContent);
      const content = [...node.childNodes].map(write).join("");
      if (["INS", "DEL"].includes(node.nodeName)) return `<span style="background:${words}">${content}</span>`;
      if (node.nodeName === "U" || node.nodeName === "S") return `<${node.nodeName}>${content}</${node.nodeName}>`;
      return node.className === "number" ? `${content}&nbsp; ` : content;
    };
    const inside = (sign ? `${sign} ` : "") + [...copy.childNodes].map(write).join("");
    const background = color ? `background:${color};` : "";
    const letters = row.classList.contains("gap") ? "#52606d" : "#1b2836";
    const content = row.matches(".title, .heading") ? `<b>${inside}</b>` : inside || "&nbsp;";
    html.push(`<p style="margin:0;padding:2px 6px;${background}color:${letters}">${content}</p>`);
  }
  return { html: html.join("\n"), text: `${text.join("\n")}\n` };
}
