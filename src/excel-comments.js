import { RichText } from "./excel-text.js";
import { readOfficeXml, relationships } from "./office.js";
import { say } from "./phrase.js";
import { withoutAuthor } from "./sheet.js";

// The comments of a sheet. `people` has the names of who wrote the newer ones, by their id.
export function* commentLines(zip, sheet, people) {
  const links = relationships(zip, sheet).filter(({ part }) => part && zip.has(part));
  const partsOf = (wanted) => links.filter(({ type }) => type === wanted).map(({ part }) => part);
  const threads = partsOf("threadedComment").flatMap((part) => readThreads(zip, part, people));
  const cells = new Set(threads.map(({ cell }) => cell));
  // Next to a comment with replies, Excel saves a copy for old versions, with a text that asks for a newer one.
  const isCopy = ({ cell, author }) => author.startsWith("tc=") && cells.has(cell);
  const notes = partsOf("comments").flatMap((part) => readNotes(zip, part));
  for (const { cell, author, text } of [...notes.filter((note) => !isCopy(note)), ...threads]) {
    yield say`[comment ${cell}] ${author}: ${text}`;
  }
}

// The ones that Excel calls notes now.
function readNotes(zip, part) {
  const notes = [];
  const authors = [];
  let inAuthor = false;
  let note;
  for (const event of readOfficeXml(zip, part)) {
    const { open, close, attributes, text } = event;
    if (open === "s:author") {
      inAuthor = true;
      authors.push("");
    } else if (close === "s:author") inAuthor = false;
    else if (inAuthor && text) authors[authors.length - 1] += text;
    else if (open === "s:comment") {
      note = { cell: attributes.ref, author: authors[Number(attributes.authorId)] ?? "", content: new RichText() };
    } else if (close === "s:comment") {
      const { cell, author, content } = note;
      notes.push({ cell, author, text: withoutAuthor(content.text, author) });
      note = undefined;
    } else note?.content.add(event);
  }
  return notes;
}

// The comments with replies, each one after the one that it answers.
function readThreads(zip, part, people) {
  const threads = [];
  let inText = false;
  for (const { open, close, attributes, text } of readOfficeXml(zip, part)) {
    if (open === "tc:threadedComment") {
      threads.push({ cell: attributes.ref, author: people.get(attributes.personId) ?? "", text: "" });
    } else if (open === "tc:text") inText = true;
    else if (close === "tc:text") inText = false;
    else if (inText && text) threads.at(-1).text += text;
  }
  return threads;
}

export function readPeople(zip, part) {
  const people = new Map();
  if (!part) return people;
  for (const { open, attributes } of readOfficeXml(zip, part)) {
    if (open === "tc:person") people.set(attributes.id, attributes.displayName ?? "");
  }
  return people;
}
