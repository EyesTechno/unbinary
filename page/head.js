// The page in each language: English in the root, and the others in a folder, such as es/. The texts are in the HTML, so
// search engines and the previews of links in chats have them without running anything.
import { TEXTS } from "./i18n.js";

const SITE = "https://eyestechno.github.io/unbinary/";
const SHARE = { width: 1200, height: 630 };

export const folderOf = (lang) => (lang === "en" ? "" : `${lang}/`);
export const escapeHtml = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);

export function makePage(template, lang) {
  const texts = TEXTS[lang];
  const url = SITE + folderOf(lang);
  const image = `${SITE}share-${lang}.png`;
  const others = Object.keys(TEXTS).filter((name) => name !== lang);
  // What the page is, in the words of https://schema.org.
  const about = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "unbinary",
    url,
    description: texts.description,
    image,
    inLanguage: lang,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Any",
    browserRequirements: "JavaScript",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    license: "https://github.com/EyesTechno/unbinary/blob/main/LICENSE",
  };
  const head = [
    `<title>${escapeHtml(texts.pageTitle)}</title>`,
    meta("name", "description", texts.description),
    `<link rel="canonical" href="${url}">`,
    ...Object.keys(TEXTS).map((name) => `<link rel="alternate" hreflang="${name}" href="${SITE}${folderOf(name)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}">`,
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", "unbinary"),
    meta("property", "og:title", texts.pageTitle),
    meta("property", "og:description", texts.description),
    meta("property", "og:url", url),
    meta("property", "og:locale", texts.locale),
    ...others.map((name) => meta("property", "og:locale:alternate", TEXTS[name].locale)),
    meta("property", "og:image", image),
    meta("property", "og:image:width", SHARE.width),
    meta("property", "og:image:height", SHARE.height),
    meta("property", "og:image:alt", texts.shareAlt),
    meta("name", "twitter:card", "summary_large_image"),
    // It is data, which the browser does not run. A "<" in it could close the element.
    `<script type="application/ld+json">${JSON.stringify(about).replaceAll("<", "\\u003c")}</script>`,
  ];
  const details = texts.about.map(
    ([title, lines]) => `<details><summary>${escapeHtml(title)}</summary><ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul></details>`,
  );
  const root = "../".repeat(folderOf(lang).split("/").length - 1);
  return template
    .replace('<html lang="en">', () => `<html lang="${lang}">`)
    .replace(/<title><\/title>\n<!--.*-->/, () => head.join("\n"))
    .replace(/(<\w+[^>]* data-text="(\w+)"[^>]*>)[^<]*/g, (_, tag, name) => tag + escapeHtml(texts[name]))
    .replace('<section id="about">', (tag) => tag + details.join(""))
    .replaceAll(/(href|src)="((?:style|page)[./][^"]*)"/g, (_, name, file) => `${name}="${root}${file}"`);
}

const meta = (kind, name, content) => `<meta ${kind}="${name}" content="${escapeHtml(String(content))}">`;
