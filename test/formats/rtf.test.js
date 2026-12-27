import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes } from "../helpers.js";

const FONTS =
  "{\\fonttbl{\\f0\\fcharset0 Arial;}{\\f1\\fcharset204 Arial Cyr;}{\\f2\\fcharset128 MS Mincho{\\*\\falt x};}}";
const linesOf = (t, body, start = "{\\rtf1\\ansi\\ansicpg1252\\deff0") =>
  contentOf(t, Buffer.from(`${start}${FONTS}{\\stylesheet{\\s0 Normal;}}${body}}`, "latin1"));

test("shows one line for each paragraph, without the formats", async (t) => {
  const body =
    "\\pard\\b Bold\\b0  and\r\n {\\i italic}\\tab x\\par\\par 1\\line 2\\\n\\{\\\\\\}\\~a\\emdash b{\\*\\unknown no}{\\v hidden}\\par";
  assert.deepEqual(await linesOf(t, body), ["Bold and italic\tx", "", "1", "2", "{\\}\u00a0a—bhidden"]);
});

test("reads characters of other code pages and of Unicode", async (t) => {
  const body = `\\'93\\'f1\\'94 {\\f1\\'cc\\'e8\\'f0} {\\f2\\'93\\'fa\\'96{}{\\f2\\'96\\'7b}\\'83A} \\u8364? \\uc2\\u-10179\\'3f\\'3f\\u-8704??{\\uc0\\u241}n`;
  assert.deepEqual(await linesOf(t, body), ["“ñ” Мир 日\ufffd本ア € 😀ñn"]);
});

test("shows once the text that is also there for programs without Unicode", async (t) => {
  const body = "Price: {\\upr{10 EUR}{\\*\\ud{10 \\u8364?}}} a month{\\footnote {\\upr{a\\par b}{\\*\\ud{\\u241?}}}}";
  assert.deepEqual(await linesOf(t, body), ["Price: 10 € a month[footnote: ñ]"]);
});

test("shows lists, tables and links", async (t) => {
  const body = `{\\listtext 1.\\tab}\\ls1 One\\par\\pard{\\listtext a.\\tab}\\ilvl1 Two\\par\\pard
    \\trowd\\intbl A\\cell B\\par C\\cell\\row \\trowd\\intbl {\\listtext -}D\\cell\\cell\\row\\pard
    {\\field{\\*\\fldinst{HYPERLINK "https://example.com/" \\\\l "a"}}{\\fldrslt{\\ul site}}} {\\field{\\*\\fldinst PAGE}{\\fldrslt 7}} {\\field{\\*\\fldinst PAGEREF a}{\\fldrslt ?}}`.replace(
    /\n */g,
    "\n",
  );
  assert.deepEqual(await linesOf(t, body), [
    "- One",
    "  - Two",
    "| A | B<br>C |",
    "| - D |  |",
    "[site](https://example.com/#a) [number] ?",
  ]);
});

test("a paragraph with an empty label, such as the headings of LibreOffice, is not in a list", async (t) => {
  const body = `{\\listtext\\pard\\plain \\tab}\\ls1 Terms\\par{\\listtext\\bullet\\tab}One\\par{\\pntext\\'b7\\tab}Two`;
  assert.deepEqual(await linesOf(t, body), ["Terms", "- One", "- Two"]);
});

test("shows headings, by the name of their style or of the one that it is based on", async (t) => {
  const styles = `{\\stylesheet{\\s0 Normal;}{\\s1\\sbasedon0\\snext0\\b heading 1,Chapter;}{\\*\\cs3\\additive heading 9;}
    {\\s2{\\*\\keycode \\shift\\ctrl n}\\sbasedon0 Heading 2;}{\\s4\\sbasedon2 Clause;}{\\s5\\sbasedon5 Loop;}{\\s6 heading 10;}}`;
  const body = `\\pard\\s1 Terms\\line and more\\par\\pard\\s0 Text\\par\\pard\\s2{\\listtext 1.1\\tab}Price\\par{\\listtext 1.2\\tab}Date\\line end\\par
    \\pard\\s4 Clause\\par\\pard\\s5 Loop\\par\\pard\\s6 Ten\\par\\pard\\s7 None\\par\\pard\\cs3 Word\\par
    \\trowd\\pard\\intbl\\s1 Cell{\\footnote\\pard\\s0 Note}\\cell\\row\\pard End\\par\\page\\pard\\s1 Next page`;
  const bytes = Buffer.from(`{\\rtf1\\ansi${styles}${body}}`.replace(/\n */g, "\n"), "latin1");
  assert.deepEqual(await contentOf(t, bytes), [
    "# Terms",
    "and more",
    "Text",
    "## Price",
    "## Date",
    "end",
    "## Clause",
    "Loop",
    "Ten",
    "None",
    "Word",
    "| # Cell[footnote: Note] |",
    "End",
    "",
    "# Next page",
  ]);
});

test("shows notes, comments, changes, text boxes and headers", async (t) => {
  const body =
    `{\\header Page\\par}{\\headerf Page\\par}{\\footerl End}Text{\\footnote  One\\par Two}{\\footnote\\ftnalt End}
    {\\*\\atnid AB}{\\*\\atnauthor Ann}\\chatn{\\*\\annotation {\\*\\atnref 1}Why?} {\\deleted old}{\\deleted er}{\\revised new}
    {\\shp{\\*\\shpinst{\\sp{\\sn a}{\\sv 1}}{\\shptxt Box\\par}}{\\shprslt Box}}\\par After`.replace(/\n */g, "\n");
  assert.deepEqual(await linesOf(t, body), [
    "Text[footnote: One<br>Two][endnote: End][comment: Why?] [-older-]{+new+}",
    "Box",
    "After",
    "",
    "== Header",
    "Page",
    "",
    "== Footer",
    "End",
  ]);
});

test("shows a deleted paragraph mark, which joins two paragraphs", async (t) => {
  const body = "One{\\deleted\\par}two\\par{\\deleted Old.\\par}Last";
  assert.deepEqual(await linesOf(t, body), ["One[-¶-]", "two", "[-Old.¶-]", "Last"]);
});

test("shows a new paragraph mark, which cuts a paragraph in two", async (t) => {
  const body = "One{\\revised\\par}two\\par{\\revised New.\\par}Last";
  assert.deepEqual(await linesOf(t, body), ["One{+¶+}", "two", "{+New.¶+}", "Last"]);
});

test("shows a text box after its paragraph, also if the paragraph has line breaks", async (t) => {
  const body = "{\\shp{\\*\\shpinst{\\shptxt Box\\par}}}One\\line two\\par Three";
  assert.deepEqual(await linesOf(t, body), ["One", "two", "Box", "Three"]);
});

test("shows a checksum for each image, and the properties that do not change on every save", async (t) => {
  const image =
    "{\\pict{\\*\\blipuid 00ff}\\pngblip\\picw1 6162\r\n63}{\\*\\shppict{\\pict\\jpegblip\\bin3 }{\\}}{\\nonshppict{\\pict 00}}";
  const info =
    "{\\info{\\title A \\endash  \\'f1}{\\author Ann}{\\operator Bob}{\\nofpages3}{\\upr{\\keywords ?}{\\*\\ud{\\keywords \\u8364?}}}{\\*\\company Acme}}";
  assert.deepEqual(await linesOf(t, `${info}x${image}`), [
    "x[png 3 bytes ba7816bf8f01cfea][jpeg 3 bytes e8d0fb299adf30c6]",
    "",
    "== Properties",
    "Title: A – ñ",
    "Author: Ann",
    "Company: Acme",
    "Keywords: €",
  ]);
});

test("reads files that are cut or have too many groups", async (t) => {
  const read = (text) => convertBytes(t, Buffer.from(text));
  assert.match((await read("{\\rtf1 One{\\b two")).text, /^One two\n|^Onetwo\n/);
  assert.match((await read("{\\rtf1 a}}}{\\b no")).text, /^a\n/);
  assert.match((await read("{\\rtf1 \\bin99999999999999999999 a")).text, /^\n?== File/);
  assert.match((await read(`{\\rtf1 ${"{".repeat(5000)}`)).text, /too many groups/);
});

test("shows what somebody chose in the check boxes and lists of forms", async (t) => {
  const field = (code, data) =>
    `{\\field{\\*\\fldinst{ ${code} }{\\*\\datafield 6500}{\\*\\formfield{${data}}}}{\\fldrslt }}`;
  const box = (data) => field("FORMCHECKBOX", `\\fftype1${data}\\ffhps20{\\*\\ffname Check1}`);
  const list = (data) => field("FORMDROPDOWN", `\\fftype2${data}{\\*\\ffl Card}{\\*\\ffl Cash \\'80}`);
  const body = `Paid: ${box("\\ffres1\\ffdefres0")}\\par Signed: ${box("\\ffres0\\ffdefres1")}\\par
    Usual: ${box("\\ffres25\\ffdefres1")} ${box("")} {\\revised ${box("\\ffres1")}}\\par
    By: ${list("\\ffres1")}, ${list("\\ffres25\\ffdefres0")}, ${list("\\ffres9")}.\\par
    Name: {\\field{\\*\\fldinst{ FORMTEXT }{\\*\\formfield{\\fftype0{\\*\\ffdeftext x}}}}{\\fldrslt Ann}}`;
  assert.deepEqual(await linesOf(t, body.replace(/\n */g, "\n")), [
    "Paid: ☒",
    "Signed: ☐",
    "Usual: ☒ ☐ {+☒+}",
    "By: Cash €, Card, .",
    "Name: Ann",
  ]);
});
