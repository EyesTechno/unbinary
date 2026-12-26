// Makes the pictures that chats and social networks show with a link to the page: the real result of its Word example. Run
// it with e2e/server.js on, after a change in how the result looks.
import { chromium } from "@playwright/test";
import { folderOf } from "./head.js";
import { TEXTS } from "./i18n.js";

const STYLE = `
  body { zoom: 1.35; }
  main { max-width: none; padding: 34px 40px; }
  h1 { font-size: 45px; }
  #files, #examples, #result > :not(.diff) { display: none; }
  #progress { margin: 14px 0; }
`;

const browser = await chromium.launch();
for (const lang of Object.keys(TEXTS)) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "light" });
  await page.goto(`http://localhost:${process.env.PORT || 8125}/unbinary/${folderOf(lang)}`);
  await page.locator("#word").click();
  await page.locator(".diff").waitFor();
  // The page only takes styles from its own files, but not from a test.
  await page.evaluate((style) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style);
    document.adoptedStyleSheets = [sheet];
    document.activeElement.blur();
    scrollTo(0, 0);
  }, STYLE);
  await page.screenshot({ path: `${import.meta.dirname}/share-${lang}.png` });
}
await browser.close();
