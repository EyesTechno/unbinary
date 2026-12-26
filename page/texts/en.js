const plural = (count, one, many) => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export default {
  pageTitle: "Compare two Word, Excel, PowerPoint or PDF files without uploading them",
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
    time: "It took more than 30 seconds, so the page stopped it.",
    memory: "These files need more memory than the browser gives to a page.",
    load: "A part of this page did not load. Check your connection and load the page again.",
  },

  identical: "The two files are identical.",
  sameText: "The text is the same, but the files are not.",
  sameAll: "Everything that this page can read is the same. The files are not identical, which is normal if one was saved again.",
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

  partsTitle: (count) => plural(count, "part inside the file is different", "parts inside the file are different"),
  partsText: "A Word, Excel or PowerPoint file is a package of small files. These changed too, for example by a new picture, a color or only by saving. A change that does not show above is in one of them.",
  pagesTitle: (count) => plural(count, "page of the PDF is drawn in another way", "pages of the PDF are drawn in another way"),
  pagesText: "This includes the ones where the text changed, and also changes that the text does not show, such as a line or a color.",
  page: (number) => `Page ${number}`,
  partKinds: { changed: "", added: " (new)", removed: " (removed)" },
  partNames: [
    [/(^|\/)media\/|^Pictures\/|\.(png|jpe?g|gif|emf|wmf|svg)$/i, "picture"],
    [/(^|\/)theme\//, "colors and fonts"],
    [/styles[^/]*\.xml$/, "styles"],
    [/(^|\/)charts?\//, "chart"],
    [/vbaProject/, "macros"],
    [/^docProps\/|^meta\.xml$/, "properties, such as dates"],
    [/(settings|calcChain|viewProps|presProps)\.xml$/, "settings"],
    [/(^|\/)(slides|worksheets)\/[^/]+$|^(word\/document|content)\.xml$/, "content"],
  ],

  // In front of the reason, which is the one of the command line if it is not below.
  unreadable: (name, reason) => `${name} could not be read: ${reason}.`,
  reasons: [
    [/^it is encrypted$/, "it needs a password. Open it, save a copy without one and choose that copy"],
    [/^it is of a kind that only/, "this page does not read SQLite databases or WOFF2 fonts, but the command line does"],
    [/^it is encrypted, damaged or/, "it is not one of the kinds of file that the page knows, or it is damaged"],
    [/^it is too large$/, "it has more than 100 MB"],
    [/too large once unpacked$/, "it has more than 150 MB once unpacked"],
    [/^the browser could not open it$/, "the browser could not open it. If it is on another computer or in the cloud, download it first"],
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
        "The text, line by line, and also what is easy to miss: footnotes, headers, comments, tracked changes, styles, formulas, formats of cells, hidden sheets and notes of slides.",
        "It does not show how the pages look, or fonts and colors that are not in a style.",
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
        "It has no cookies, no counters of visits and no ads, and the code is open.",
      ],
    ],
    [
      "For files in git",
      ["The command line of unbinary shows the same in git diff, and also reads SQLite databases. It is free too: see the link to GitHub below."],
    ],
  ],
  foot: "Free and open source, under the MIT License.",
};
