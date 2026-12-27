import { readFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { makeWord, makeZip, wordParts } from "../../test/helpers.js";
import { samples } from "../sample.js";

const paragraph = (text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const word = (...texts) => makeWord(texts.map(paragraph).join(""));
const text = (...lines) => Buffer.from(`${lines.join("\n")}\n`);
const numbers = (count) => Array.from({ length: count }, (_, index) => `line ${index + 1}`);

const status = (page) => page.locator("#status");
const rows = (page, kind) => page.locator(`.diff .${kind}`);

const choose = async (page, before, after, names = ["old.docx", "new.docx"]) => {
  await page.getByLabel("Old version").setInputFiles({ name: names[0], mimeType: "", buffer: before });
  await page.getByLabel("New version").setInputFiles({ name: names[1], mimeType: "", buffer: after });
};

// Drops or pastes files, or text, somewhere on the page.
const send = (page, selector, type, { files = [], content = "" }) =>
  page.locator(selector).evaluate(
    (target, { type, files, content }) => {
      const data = new DataTransfer();
      for (const { name, bytes, lastModified } of files)
        data.items.add(new File([Uint8Array.from(bytes)], name, { lastModified }));
      if (content) data.setData("text/plain", content);
      const event = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
      // Firefox leaves out what a script puts in a ClipboardEvent.
      Object.defineProperty(event, "clipboardData", { value: data });
      target.dispatchEvent(event);
    },
    { type, content, files: files.map(([name, bytes, lastModified]) => ({ name, bytes: [...bytes], lastModified })) },
  );

test("shows the example of Word with one click", async ({ page }) => {
  await page.goto("");
  await page.getByRole("button", { name: "Word" }).click();
  await expect(status(page)).toHaveText("5 lines changed, 1 new.");
  await expect(status(page)).toBeFocused();
  await expect(page.getByText("Where: main text (3), Footnotes (1), Header (1), Styles (1)")).toBeVisible();
  await expect(rows(page, "removed").locator("del")).toHaveText(["80", "30", "no", "1", "1F3864"]);
  await expect(rows(page, "added").last()).toContainText("color C00000");
  await expect(page.getByRole("heading", { name: "Footnotes" })).toBeVisible();
  await page.getByText("1 part inside the file is different").click();
  await expect(page.getByText("text and formats", { exact: true })).toBeVisible();
});

test("leaves the focus where the person put it in the meantime", async ({ page }) => {
  await page.goto("");
  await page.evaluate(() => {
    document.querySelector("#word").click();
    document.querySelector("nav a").focus();
  });
  await expect(rows(page, "added").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "GitHub" })).toBeFocused();
});

test("shows the example of PDF, where one new sentence moves the words after it", async ({ page }) => {
  await page.goto("");
  await page.getByRole("button", { name: "PDF" }).click();
  await expect(status(page)).toHaveText("4 lines changed, 1 new.");
  await expect(page.getByText("Where: Page 1 (3), Page 2 (2)")).toBeVisible();
  await expect(rows(page, "removed").locator("del")).toHaveText(["110", "0.24", "30"]);
  await expect(page.getByRole("heading", { name: "Page 2" })).toBeVisible();
});

test("works in Spanish, and changes language with files open", async ({ page }) => {
  await page.goto("");
  await page.getByRole("button", { name: "Excel" }).click();
  await expect(status(page)).toHaveText("4 lines changed, 2 new.");
  await page.getByLabel("Language").selectOption("es");
  await expect(page).toHaveTitle(/^Compara dos archivos/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mira qué cambió entre dos archivos");
  await expect(rows(page, "title").first()).toHaveText("Hoja: Gastos");
  await expect(status(page)).toHaveText("4 líneas cambiadas, 2 nuevas.");
  await expect(page).toHaveURL(/\/unbinary\/es\/$/);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page
    .getByLabel("Versión antigua")
    .setInputFiles({ name: "a.docx", mimeType: "", buffer: Buffer.from("PK\x03\x04 cut") });
  await page.getByLabel("Versión nueva").setInputFiles({ name: "b.docx", mimeType: "", buffer: word("a") });
  await expect(status(page)).toHaveText(/^No se pudo leer a\.docx: /);
  await expect(status(page)).not.toHaveText(/ZIP directory|damaged/);
});

test("the page in Spanish is in Spanish for everybody, and one can leave it", async ({ page }) => {
  const problems = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await page.goto("es/");
  await page.getByRole("button", { name: "PDF" }).click();
  await expect(status(page)).toHaveText("4 líneas cambiadas, 1 nueva.");
  await page.getByLabel("Idioma").selectOption("en");
  await expect(status(page)).toHaveText("4 lines changed, 1 new.");
  await expect(page).toHaveURL(/\/unbinary\/$/);
  expect(problems).toEqual([]);
});

test("works inside another page, in the language that it asks for", async ({ page, baseURL }) => {
  const host = new URL("/host.html", baseURL).href;
  await page.route(host, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!DOCTYPE html><html lang="en"><title>Host</title><h1>Host</h1><iframe title="Compare" src="/unbinary/?embed&lang=es" style="width:100%;height:300px;border:0"></iframe>',
    }),
  );
  await page.goto(host);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator("html")).toHaveAttribute("lang", "es");
  await expect(frame.locator("#files")).toBeVisible();
  await expect(frame.getByRole("heading", { level: 1 })).toHaveText("Mira qué cambió entre dos archivos");
  for (const id of ["#lead", "footer", "#lang"]) await expect(frame.locator(id)).toBeHidden();
  await expect(frame.getByText("Qué lee", { exact: true })).toBeVisible();
  expect((await frame.locator("#files").boundingBox()).y - (await page.locator("iframe").boundingBox()).y).toBe(12);

  // The page around it can give it the height of its content.
  const heightOf = () => page.locator("iframe").evaluate((one) => one.contentDocument.documentElement.offsetHeight);
  const before = await heightOf();
  await page.locator("iframe").evaluate((one) => (one.style.height = "4000px"));
  expect(await heightOf()).toBe(before);
  await frame.getByRole("button", { name: "Word" }).click();
  await expect(frame.locator(".diff")).toBeVisible();
  expect(await heightOf()).toBeGreaterThan(before);
  expect(
    await page.locator("iframe").evaluate((one) => one.contentDocument.documentElement.scrollWidth <= one.clientWidth),
  ).toBe(true);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);

  await page.goto("es/?embed&lang=en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#files")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Only with both, and with a language that it has.
  await page.goto("?lang=es");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByLabel("Language")).toBeVisible();
  await page.goto("?embed&lang=constructor");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("says the formats in Spanish, and leaves the text of the document as it is", async ({
  page,
  context,
  browserName,
}) => {
  const run = (text, format = "") => `<w:r><w:rPr>${format}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const line = (content, format = "") => `<w:p><w:pPr>${format}</w:pPr>${content}</w:p>`;
  const due = (format) => line(run("Payment is due in ") + run("14 days", format) + run("."));
  const note = line(run("[hidden] bold in Page: align center"));
  const [clause, first, second] = [
    line(run("The clause that moves"), '<w:jc w:val="right"/>'),
    line(run("One that stays"), '<w:jc w:val="center"/>'),
    line(run("Another that stays"), '<w:jc w:val="both"/>'),
  ];
  const files = [
    makeWord(clause + first + second + due("") + note),
    makeWord(
      first +
        second +
        clause +
        due('<w:b/><w:color w:val="FF0000"/><w:u w:val="wave"/>') +
        note.replace("[hidden]", "[hidden] not"),
    ),
  ];
  const added = '"14 days" en "Payment is due in 14 days.": negrita, subrayado ondulado, color FF0000';
  const expected = (rows) => expect(rows.filter({ hasText: "14 days" }).last()).toHaveText(`Nuevo: ${added}`);

  await page.goto("es/");
  await page.getByLabel("Versión antigua").setInputFiles({ name: "a.docx", mimeType: "", buffer: files[0] });
  await page.getByLabel("Versión nueva").setInputFiles({ name: "b.docx", mimeType: "", buffer: files[1] });
  await expected(rows(page, "added"));
  await expect(rows(page, "added").first()).toHaveText("Nuevo: [hidden] not bold in Page: align center");
  await expect(rows(page, "moved")).toHaveText([
    "Movido: The clause that moves",
    'Movido: "The clause that moves": alineación: derecha',
  ]);
  await expect(page.locator(".diff")).toContainText("Formatos");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(rows(page, "added").last()).toBeVisible();
  await page.emulateMedia({ media: null });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar" }).click(),
  ]);
  const other = await context.newPage();
  await other.setContent(await readFile(await download.path(), "utf8"));
  await expected(rows(other, "added"));
  await other.close();
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copiar los cambios" }).click();
    await expect(page.getByText("Copiado.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`Nuevo: ${added}\n`);
  }

  await page.getByLabel("Idioma").selectOption("en");
  await expect(rows(page, "added").last()).toHaveText(
    'New: "14 days" in "Payment is due in 14 days.": bold, underline wave, color FF0000',
  );
});

test("cannot connect to anything, and works without a connection", async ({ page, context, browserName }) => {
  const addresses = [];
  page.on("request", (request) => addresses.push(request.url()));
  const [worker] = await Promise.all([page.waitForEvent("worker"), page.goto("")]);
  const connect = async () => {
    const tries = [
      () => fetch("https://example.com/"),
      () => fetch(`${self.location.protocol === "blob:" ? "" : location.origin}/unbinary/style.css`),
      () =>
        new Promise((resolve, reject) => {
          const socket = new WebSocket("wss://example.com/");
          socket.onopen = resolve;
          socket.onerror = reject;
        }),
    ];
    const results = await Promise.allSettled(tries.map((run) => run()));
    return results.map((result) => result.status);
  };
  await expect.poll(() => addresses.some((address) => address.endsWith("/page/examples.js"))).toBe(true);
  // Firefox does not let the tests run code in a worker, so there the next test is the only one.
  if (browserName !== "firefox") expect(await worker.evaluate(connect)).toEqual(["rejected", "rejected", "rejected"]);
  expect(await page.evaluate(connect)).toEqual(["rejected", "rejected", "rejected"]);

  await context.setOffline(true);
  addresses.length = 0;
  await choose(page, word("one"), word("two"));
  await expect(status(page)).toHaveText("1 line changed.");
  // To choose another file stops the worker and starts a new one.
  await choose(page, word("three"), word("three", "four"));
  await expect(status(page)).toHaveText("1 new line.");
  await page.getByRole("button", { name: "Excel" }).click();
  await expect(status(page)).toHaveText("4 lines changed, 2 new.");
  // Some browsers count reading a file as a request.
  expect(addresses.filter((address) => !address.startsWith("blob:"))).toEqual([]);
});

test("gives the worker the rules of the page", async ({ page }) => {
  // The same rules, with a script that is only for this test.
  const code =
    'postMessage({ ready: true }); addEventListener("message", ({ data: { id } }) => fetch("https://example.com/").then(() => postMessage({ id, result: { kind: "identical" } }), (error) => postMessage({ id, error: String(error) })));';
  await page.route("**/page/worker-code.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: `export default ${JSON.stringify(code)};` }),
  );
  const reached = [];
  await page.route("https://example.com/**", (route) => {
    reached.push(route.request().url());
    return route.fulfill({ body: "", headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("");
  await choose(page, word("one"), word("two"));
  await expect(status(page)).toHaveText(/more memory/);
  expect(reached).toEqual([]);
});

test("takes two files at once, the oldest first", async ({ page }) => {
  await page.goto("");
  const files = [
    ["report 10.docx", word("ten")],
    ["report 9.docx", word("nine")],
  ];
  await page.getByLabel("New version").setInputFiles(files.map(([name, buffer]) => ({ name, mimeType: "", buffer })));
  await expect(rows(page, "removed")).toHaveText("Removed: nine");
  await page.getByRole("button", { name: "Swap the two files" }).click();
  await expect(rows(page, "removed")).toHaveText("Removed: ten");
  await send(page, "h1", "drop", {
    files: [
      ["a.docx", word("late"), 1.7e12],
      ["b.docx", word("early"), 1.6e12],
    ],
  });
  await expect(rows(page, "removed")).toHaveText("Removed: early");
});

test("takes files that are dropped or pasted, and pasted text", async ({ page }) => {
  await page.goto("");
  await send(page, "h1", "drop", { files: [["one.docx", word("first")]] });
  await expect(status(page)).toHaveText("Now choose the new version.");
  await send(page, "body", "paste", { files: [["two.docx", word("second")]] });
  await expect(rows(page, "added")).toHaveText("New: second");
  await send(page, "#before", "drop", { files: [["three.docx", word("third")]] });
  await expect(rows(page, "removed")).toHaveText("Removed: third");
  await page.getByLabel("New version").focus();
  await send(page, "#after", "paste", { content: "third\nand more\n" });
  await expect(page.locator(".slot").last()).toContainText("pasted text");
  await expect(rows(page, "added")).toHaveText("New: and more");
  await send(page, "h1", "drop", { files: [1, 2, 3].map((name) => [String(name), text("a")]) });
  await expect(status(page)).toHaveText("Choose two files at most.");
});

test("takes text that is pasted with the keyboard", async ({ page, browserName }) => {
  // The others use the clipboard of the computer, and the test would replace what is there.
  test.skip(browserName !== "firefox");
  await page.goto("");
  await choose(page, text("first"), text("second"), ["a.txt", "b.txt"]);
  await page.evaluate(() => {
    const field = document.createElement("textarea");
    field.value = "third";
    document.body.append(field);
    field.select();
  });
  await page.keyboard.press("ControlOrMeta+C");
  await page.evaluate(() => document.querySelector("textarea").remove());
  await page.getByLabel("New version").focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(page.locator(".slot").last()).toContainText("pasted text");
  await expect(rows(page, "added")).toHaveText("New: third");
});

test("shows the text of the files as text, with what is hidden in it", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs++;
    return dialog.dismiss();
  });
  await page.goto("");
  const code = "<img src=x onerror=alert(1)><script>alert(2)</script>";
  const escaped = code.replaceAll("<", "&lt;");
  await choose(page, word("pay\u00a0now", "same"), word("pay now", "same", escaped, "abc\u202edcba"), [
    `${code}.docx`,
    "in\u202evoice.docx",
  ]);
  await expect(rows(page, "added").nth(1)).toHaveText(`New: ${code}`);
  await expect(rows(page, "added").last()).toHaveText("New: abc\\u{202e}dcba");
  await expect(rows(page, "removed").locator("del").first()).toContainText("\\u{a0}");
  await expect(page.locator(".slot").first()).toContainText(code);
  await expect(page.locator(".slot").last()).toContainText("in\\u{202e}voice.docx");
  await expect(page.locator("main img, main script")).toHaveCount(0);
  expect(dialogs).toBe(0);
});

test("says why a file cannot be read", async ({ page }) => {
  await page.goto("");
  const good = word("text");
  const encrypted = makeZip(wordParts(paragraph("a")), (_, entry) => Object.assign(entry, { flags: 1 }));
  const database = Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(600)]);
  const reasons = [
    ["locked.docx", encrypted, /^locked\.docx could not be read: it needs a password\./],
    ["app.db", database, /does not read SQLite databases/],
    ["file.bin", Buffer.from([0, 1, 2, 3, 200]), /not one of the kinds of file that the page knows/],
    [
      "cut.docx",
      good.subarray(0, 300),
      "cut.docx could not be read: it is damaged or not complete. Copy or download it again.",
    ],
  ];
  for (const [name, bytes, reason] of reasons) {
    await choose(page, good, bytes, ["good.docx", name]);
    await expect(status(page)).toHaveText(reason);
    await expect(page.locator("#result")).toBeEmpty();
  }
});

test("tells apart identical files and files where only a part is different", async ({ page }) => {
  await page.goto("");
  await choose(page, word("a"), word("a"));
  await expect(status(page)).toHaveText("The two files are identical.");
  const withPicture = (content) => makeWord(paragraph("a"), {}, { "word/media/image1.png": content });
  await choose(page, withPicture("one"), withPicture("two"));
  await expect(status(page)).toHaveText("The text is the same, but the files are not.");
  await expect(page.getByText("Also different: 1 picture. The page does not show what changed there.")).toBeVisible();
  await page.getByText("Technical details").click();
  await expect(page.getByText("word/media/image1.png: picture")).toBeVisible();
  // Saving a file again changes its dates.
  const saved = (date) => makeWord(paragraph("a"), {}, { "docProps/core.xml": `<a>${date}</a>` });
  await choose(page, saved(1), saved(2));
  await expect(page.locator("#result")).toContainText(/Only the properties or settings changed|1 line changed/);
});

test("shows headings, lists and tracked changes as Word does, and not with signs", async ({ page }) => {
  await page.goto("");
  const run = (text) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const styles =
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 1"/></w:style></w:styles>';
  const styled = (style, content) => `<w:p><w:pPr>${style}</w:pPr>${content}</w:p>`;
  const [heading, item] = ['<w:pStyle w:val="H"/>', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'];
  const make = (...content) =>
    makeWord(content.join(""), { rId1: ["styles", "styles.xml"] }, { "word/styles.xml": styles });
  await choose(
    page,
    make(styled(heading, run("Pay")), styled(item, run("Within 30 days")), paragraph("End")),
    make(
      styled(heading, run("Pay")),
      styled(
        item,
        `${run("Within ")}<w:del><w:r><w:delText>30</w:delText></w:r></w:del><w:ins>${run("14")}</w:ins>${run(" days")}`,
      ),
      styled(heading, run("End")),
    ),
  );
  await expect(page.locator(".row.heading").first()).toHaveText("Pay");
  await expect(page.locator(".row.added u")).toHaveText("(added: 14)");
  await expect(page.locator(".row.added s")).toHaveText("(deleted: 30)");
  await expect(rows(page, "added").last()).toHaveText("New: Heading 1: End");
  await expect(page.locator("#result")).toContainText("The new version has tracked changes.");
  await expect(page.locator(".diff")).not.toContainText(/# |\{\+|\[-/);
});

test("shows the title of a section that is new", async ({ page }) => {
  await page.goto("");
  await choose(page, text("== Sheet: A", "one"), text("== Sheet: A", "one", "", "== Sheet: B", "two"), [
    "a.txt",
    "b.txt",
  ]);
  await expect(rows(page, "section")).toHaveText("New: Sheet: B");
});

test("shows text that moved in its new place", async ({ page }) => {
  await page.goto("");
  const clause = "Each party answers for its own mistakes.";
  await choose(page, word("one", "two", clause), word(clause, "one", "two"));
  await expect(status(page)).toHaveText("1 moved line.");
  await expect(rows(page, "moved")).toHaveText(`Moved: ${clause}`);
  await expect(rows(page, "place")).toHaveText([
    "Moved here from further down",
    `1 line moved up from here: ${clause}`,
  ]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("folds what did not change, and shows long results in parts", async ({ page }) => {
  await page.goto("");
  const lines = numbers(1000);
  await choose(page, text(...lines), text(...lines.with(499, "other")), ["a.txt", "b.txt"]);
  const gaps = page.getByRole("button", { name: /lines without changes/ });
  await expect(gaps).toHaveText(["Show 496 lines without changes", "Show 497 lines without changes"]);
  await gaps.first().click();
  await expect(page.locator(".diff > div").first()).toBeFocused();
  await expect(gaps.first()).toHaveText("Show 196 lines without changes");
  await gaps.first().click();
  await expect(gaps).toHaveCount(1);
  expect(await rows(page, "same").evaluateAll((all) => all.slice(0, 499).map((row) => row.textContent))).toEqual(
    lines.slice(0, 499),
  );

  await choose(page, text("start"), text("start", ...lines), ["a.txt", "b.txt"]);
  await expect(status(page)).toHaveText("1,000 new lines.");
  await expect(rows(page, "added")).toHaveCount(299);
  for (let count = 0; count < 3; count++) {
    await page.getByRole("button", { name: "Show more changes" }).click();
    await expect(rows(page, "added")).toHaveCount(Math.min(1000, 299 + 300 * (count + 1)));
  }
  await expect(page.getByRole("button", { name: "Show more changes" })).toHaveCount(0);
});

test("downloads the changes as a page that anybody can open", async ({ page, context }) => {
  await page.goto("");
  const code = "<img src=x onerror=alert(1)></style>";
  await choose(
    page,
    word("one", "two", ...numbers(400)),
    word("one", code.replaceAll("<", "&lt;"), ...numbers(400), "end"),
    [`${code}.docx`, "new.docx"],
  );
  await expect(rows(page, "added").first()).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("new-changes.html");
  const content = await readFile(await download.path(), "utf8");
  const other = await context.newPage();
  const asked = [];
  other.on("request", (request) => asked.push(request.url()));
  let dialogs = 0;
  other.on("dialog", (dialog) => dialogs++ && dialog.dismiss());
  await other.route("https://report.test/", (route) => route.fulfill({ contentType: "text/html", body: content }));
  await other.goto("https://report.test/");
  await expect(other).toHaveTitle(`Changes between ${code}.docx and new.docx`);
  await expect(rows(other, "removed")).toHaveText("Removed: two");
  await expect(rows(other, "added")).toHaveText([`New: ${code}`, "New: end"]);
  await expect(other.locator(".gap")).toHaveText("394 lines without changes");
  await expect(other.locator("main img, main script, main button")).toHaveCount(0);
  expect((await new AxeBuilder({ page: other }).analyze()).violations).toEqual([]);
  expect([asked, dialogs]).toEqual([["https://report.test/"], 0]);
  // The page goes on where it was.
  await page.getByRole("button", { name: /394 lines/ }).click();
  await expect(page.getByRole("button", { name: /94 lines/ })).toBeVisible();
});

test("copies the changes as text, and with colors for Word and mail", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("");
  await choose(page, word("one", "two &lt;b> 1"), word("one", "two &lt;b> 2"), ["old.docx", "new.docx"]);
  await page.getByRole("button", { name: "Copy the changes" }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  const [plain, html] = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return Promise.all(["text/plain", "text/html"].map(async (type) => (await item.getType(type)).text()));
  });
  expect(plain).toBe(
    "Changes between old.docx and new.docx\n1 line changed.\nWhere: main text (1)\n\none\nRemoved: two <b> 1\nNew: two <b> 2\n",
  );
  expect(html).toMatch(
    /background:\s*(#e5f6ec|rgb\(229, 246, 236\)).*>\+ two (&lt;|&#60;)b(&gt;|&#62;|>) <span style="background:\s*(#9fdfb8|rgb\(159, 223, 184\))[^>]*>2<\/span><\/p>/,
  );
});

test("stops a file that takes too long, with the button or after a time", async ({ page }) => {
  await page.clock.install();
  await page.goto("");
  // It is small, and has 20 million empty paragraphs inside.
  const slow = makeWord("<w:p/>".repeat(20_000_000));
  await choose(page, slow, word("a"));
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(status(page)).toHaveText("Cancelled.");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeHidden();
  await choose(page, slow, word("a"));
  await expect(status(page)).toHaveText("Reading old.docx…");
  // The page keeps working in the meantime.
  await page.getByText("What it reads").click();
  await expect(page.getByText("EPUB books")).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(status(page)).toHaveText(
    "It took more than 30 seconds, so the page stopped it. The command line of unbinary is faster with large files.",
  );
  await choose(page, word("one"), word("two"));
  await expect(status(page)).toHaveText("1 line changed.");
});

test("works with the keyboard", async ({ page, browserName }) => {
  // In Safari, Tab only goes to buttons if the person sets it.
  test.skip(browserName === "webkit");
  await page.goto("");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Old version")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("New version")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(status(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Copy the changes" })).toBeFocused();
});

test("has no known problems of accessibility and fits the screen", async ({ page }) => {
  await page.goto("");
  const check = async () => {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };
  await check();
  for (const summary of await page.locator("summary").all()) await summary.click();
  await page.getByRole("button", { name: "Excel" }).click();
  await expect(rows(page, "added").first()).toBeVisible();
  await page.locator("#result summary").click();
  await check();
  await choose(page, text("a".repeat(3000)), text("b".repeat(12_000)), ["a.txt", `${"long".repeat(50)}.txt`]);
  await expect(page.getByText("2,000 more characters")).toBeVisible();
  await check();
});

test("gives the same text as the command line", async ({ page }) => {
  await page.goto("");
  const [first] = samples();
  const { convert } = await import("../../src/convert.js");
  const { writeFile } = await import("node:fs/promises");
  const path = test.info().outputPath("file.docx");
  await writeFile(path, first.bytes);
  const { text: expected } = await convert(path);
  await choose(page, text("another"), first.bytes, ["a.txt", "b.docx"]);
  await expect(rows(page, "added").first()).toBeVisible();
  const added = await rows(page, "added").allTextContents();
  const lines = expected.slice(0, expected.indexOf("\n\n== Parts")).split("\n");
  expect(added.map((line) => line.replace(/^New: /, ""))).toEqual(
    lines.map((line) =>
      line
        .replace(/^== /, "")
        .replace(/ \(word\/.*\)$/, "")
        .replace(/^#+ /, "")
        .replace(/^- /, "• "),
    ),
  );
});
