// The page in each language: English in the root, and the others in a folder, such as es/. The texts are in the HTML,
// so search engines and the previews of links in chats have them without running anything.
import { TEXTS } from "./i18n.js";

const SITE = "https://eyestechno.github.io/unbinary/";
const SHARE = { width: 1200, height: 630 };

export const folderOf = (lang) => (lang === "en" ? "" : `${lang}/`);
export const escapeHtml = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);

export function makePage(template, lang) {
  const texts = TEXTS[lang];
  const root = "../".repeat(folderOf(lang).split("/").length - 1);
  return template
    .replace('<html lang="en">', () => `<html lang="${lang}">`)
    .replace(/( *)<title><\/title>\s*<!--.*-->/, (_, indent) =>
      headLines(lang)
        .map((line) => indent + line)
        .join("\n"),
    )
    .replace(/(<\w+[^>]* data-text="(\w+)"[^>]*>)[^<]*/g, (_, tag, name) => tag + escapeHtml(texts[name]))
    .replace('<section id="about">', (tag) => tag + texts.about.map(details).join(""))
    .replaceAll(/(href|src)="((?:style|page)[./][^"]*)"/g, (_, name, file) => `${name}="${root}${file}"`);
}

const details = ([title, lines]) =>
  `<details><summary>${escapeHtml(title)}</summary><ul>${lines.map(item).join("")}</ul></details>`;
const item = (line) => `<li>${escapeHtml(line)}</li>`;

const urlOf = (lang) => SITE + folderOf(lang);
const imageOf = (lang) => `${SITE}share-${lang}.png`;

// What search engines and the previews of links read.
function headLines(lang) {
  const texts = TEXTS[lang];
  const others = Object.keys(TEXTS).filter((name) => name !== lang);
  return [
    `<title>${escapeHtml(texts.pageTitle)}</title>`,
    meta("name", "description", texts.description),
    `<link rel="canonical" href="${urlOf(lang)}">`,
    ...Object.keys(TEXTS).map((name) => `<link rel="alternate" hreflang="${name}" href="${urlOf(name)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}">`,
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", "unbinary"),
    meta("property", "og:title", texts.pageTitle),
    meta("property", "og:description", texts.description),
    meta("property", "og:url", urlOf(lang)),
    meta("property", "og:locale", texts.locale),
    ...others.map((name) => meta("property", "og:locale:alternate", TEXTS[name].locale)),
    meta("property", "og:image", imageOf(lang)),
    meta("property", "og:image:width", SHARE.width),
    meta("property", "og:image:height", SHARE.height),
    meta("property", "og:image:alt", texts.shareAlt),
    meta("name", "twitter:card", "summary_large_image"),
    // It is data, which the browser does not run. A "<" in it could close the element.
    `<script type="application/ld+json">${JSON.stringify(describePage(lang)).replaceAll("<", "\\u003c")}</script>`,
  ];
}

// What the page is, in the words of https://schema.org.
const describePage = (lang) => ({
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "unbinary",
  url: urlOf(lang),
  description: TEXTS[lang].description,
  image: imageOf(lang),
  inLanguage: lang,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Any",
  browserRequirements: "JavaScript",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
  license: "https://github.com/EyesTechno/unbinary/blob/main/LICENSE",
});

const meta = (kind, name, content) => `<meta ${kind}="${name}" content="${escapeHtml(String(content))}">`;
