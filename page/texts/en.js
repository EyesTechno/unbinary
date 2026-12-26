const plural = (count, one, many) => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export default {
  pageTitle: "Compare two Word, Excel or PDF files without uploading them",
  locale: "en_US",
  description:
    "See what changed between two versions of a Word, Excel, PowerPoint, PDF or OpenDocument file. Free, without an account, and the files stay in your browser.",
  shareAlt: "A contract with the old line in red and the new one in green, and the words that changed marked",
  noScript: "This page needs JavaScript to read the files in your browser.",
  title: "See what changed between two files",
  lead: "Word, Excel, PowerPoint, PDF, OpenDocument and more. The files are read in your browser: nothing is uploaded.",
  before: "Old version",
  after: "New version",
  choose: "Choose a file, or drop or paste it here",
  swap: "Swap the two files",
  examples: "No files at hand? See an example:",
  language: "Language",
  cancel: "Cancel",
  pasted: "pasted text",
  saved: (date) => `Saved on ${date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}`,

  oneMore: { before: "Now choose the old version.", after: "Now choose the new version." },
  twoAtMost: "Choose two files at most.",
  folder: "That is a folder. Choose the files inside it.",
  reading: (name) => `Reading ${name}…`,
  comparing: "Comparing…",
  stopped: {
    cancelled: "Cancelled.",
    time: "It took more than 30 seconds, so the page stopped it. The command line of unbinary is faster with large files.",
    memory: "These files need more memory than the browser gives to a page.",
    load: "A part of this page did not load. Check your connection and load the page again.",
  },

  identical: "The two files are identical.",
  sameText: "The text is the same, but the files are not.",
  sameAll:
    "Everything that this page can read is the same. The files are not identical, which is normal if one was saved again.",
  changes: ({ changed, added, removed, moved }) => {
    const parts = [
      changed && plural(changed, "line changed", "lines changed"),
      added && `${added.toLocaleString("en")} new`,
      removed && `${removed.toLocaleString("en")} removed`,
      moved && `${moved.toLocaleString("en")} moved`,
    ].filter(Boolean);
    return `${parts.join(", ").replace(/^([\d,]+) (new|removed|moved)/, (_, count, word) => `${count} ${word} ${count === "1" ? "line" : "lines"}`)}.`;
  },
  where: "Where",
  mainText: "main text",
  others: (count) => `${count} more`,
  result: "Changes",
  row: "Row",
  removed: "Removed: ",
  added: "New: ",
  moved: "Moved: ",
  left: (count, isUp) => `${plural(count, "line", "lines")} moved ${isUp ? "up" : "down"} from here`,
  arrived: (isUp) => `Moved here from further ${isUp ? "down" : "up"}`,
  equal: (count) => plural(count, "line without changes", "lines without changes"),
  show: "Show",
  more: "Show more changes",
  rest: (count) => ` … and ${plural(count, "more character", "more characters")} in this line`,
  copy: "Copy the changes",
  copied: "Copied.",
  notCopied: "The browser did not let the page copy. Download them instead.",
  download: "Download",
  reportTitle: (before, after) => `Changes between ${before} and ${after}`,
  fileEnd: "changes",
  cut: (count) => `There are more changes. Only the first ${count.toLocaleString("en")} lines are here.`,
  madeWith: "Made with",

  partsTitle: (count) =>
    `Technical details: ${plural(count, "part inside the file is different", "parts inside the file are different")}`,
  partsText:
    "A Word, Excel or PowerPoint file is a package of small files. These ones changed. Some of them change every time that somebody saves the file.",
  pagesTitle: (count) =>
    `Technical details: ${plural(count, "page of the PDF is drawn in another way", "pages of the PDF are drawn in another way")}`,
  pagesText:
    "This includes the ones where the text changed, and also changes that the text does not show, such as a line or a color.",
  page: (number) => `Page ${number}`,
  partKinds: { changed: "", added: " (new)", removed: " (removed)" },
  partNames: {
    picture: "picture",
    theme: "colors and fonts",
    styles: "styles",
    chart: "chart",
    macros: "macros",
    properties: "properties, such as dates",
    settings: "settings",
    content: "content",
  },
  // What the lines do not show, in plain words.
  seenParts: {
    picture: (count) => plural(count, "picture", "pictures"),
    chart: (count) => plural(count, "chart", "charts"),
    theme: () => "the colors and fonts of the design",
    macros: () => "the macros",
  },
  alsoDifferent: (names) => `Also different: ${names.join(", ")}. The page does not show what changed there.`,
  looks: (pages) =>
    `${pages.length === 1 ? "Page" : "Pages"} ${pages.slice(0, 20).join(", ")}${pages.length > 20 ? "…" : ""} ${pages.length === 1 ? "looks" : "look"} different, with the same text. It can be a line, a color or a font.`,
  onlySaved:
    "Only the properties or settings changed, such as the date. This is normal if somebody opened the file and saved it again.",
  onlyLook:
    "Something that this page does not show changed. It can be where something is on the page, a format in a kind of file where the page does not show them, or a small thing that the program writes when it saves.",
  tracked: { added: "added", deleted: "deleted" },
  hasTracked: ([before, after]) =>
    `${before && after ? "Both versions have" : `The ${before ? "old" : "new"} version has`} tracked changes. What they add is underlined and what they delete is crossed out.`,
  heading: (level) => `Heading ${level}`,
  item: "List",
  // The phrases that the page says in another way than the command line, as in es-phrases.js.
  phrases: { "[merged] {1}": "[merged cells] {1}" },

  // In front of the reason, which is the one of the command line if it is not below.
  unreadable: (name, reason) => `${name} could not be read: ${reason}.`,
  reasons: [
    [/^the ZIP directory is (missing|damaged)$/, "it is damaged or not complete. Copy or download it again"],
    [/DOCTYPE/, "it has a part that the page does not read for safety"],
    [/nested too deeply$|^it has too many groups/, "it has too many things inside others"],
    [/^it is encrypted$/, "it needs a password. Open it, save a copy without one and choose that copy"],
    [
      /^it is of a kind that only/,
      "this page does not read SQLite databases or WOFF2 fonts, but the command line does",
    ],
    [/^it is encrypted, damaged or/, "it is not one of the kinds of file that the page knows, or it is damaged"],
    [/^it is too large$/, "it has more than 100 MB"],
    [/too large once unpacked$/, "it has more than 150 MB once unpacked"],
    [
      /^the browser could not open it$/,
      "the browser could not open it. If it is on another computer or in the cloud, download it first",
    ],
  ],
  titles: [],

  about: [
    [
      "What it reads",
      [
        "Word: .docx, .doc and .rtf. Excel: .xlsx and .xls. PowerPoint: .pptx, but not the old .ppt.",
        "PDF files that have text. In a scanned PDF, the pages are pictures: you only see which ones are different.",
        "OpenDocument (.odt, .ods, .odp), EPUB books, and plain text such as .txt and .csv.",
        "Also ZIP and tar files, PNG and JPEG images, certificates, fonts and property lists.",
        "The two files can be of different kinds, for example a Word file and its PDF. Then only their text is compared.",
      ],
    ],
    [
      "What the result has, and what it does not",
      [
        "The text, line by line, and also what is easy to miss: footnotes, headers, comments, tracked changes, formulas, hidden sheets and notes of slides.",
        "In Word (.docx and .doc), PowerPoint and OpenDocument text and slides, a section called Formats after the text has what someone gave to a part of it, such as bold, a font, a color or the alignment.",
        "In .docx files you also see what each style sets, and in .xlsx files the formats of the cells. In .xls, .ods, RTF and EPUB files you do not see formats.",
        "It does not show how the pages look, such as where an image is or the borders of a table in Word.",
        "In a PDF, it compares the words. If they only moved to another line or page, that is not a change.",
        "In Excel, each row is a line with its number and the letters of its columns. If you add or remove rows, the ones below and the formulas that follow them do not count as changes.",
        "Text that is now in another place is marked as moved, if it has more than a few words.",
      ],
    ],
    [
      "How to check that nothing is uploaded",
      [
        "Turn off your connection after the page loads. It works the same.",
        "The page has a rule that makes the browser block every connection, also for its own code: connect-src 'none' in its first lines.",
        "It has no cookies, no counters of visits and no ads, and the code is open. It only remembers the language that you choose, in your browser.",
        "GitHub hosts the page, so it knows that somebody opened it, as with any page. It does not get your files or their names.",
      ],
    ],
    [
      "For files in git",
      [
        "The command line of unbinary shows the same in git diff, and also reads SQLite databases. It is free too: see the link to GitHub below.",
      ],
    ],
  ],
  foot: "Free and open source, under the MIT License.",
};
