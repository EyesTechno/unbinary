import { readdir } from "node:fs/promises";

const FOLDER = new URL("../formats/", import.meta.url);

// Every file in formats/ is a format, so adding one does not touch any list.
export async function loadFormats() {
  const names = (await readdir(FOLDER)).filter((name) => name.endsWith(".js")).sort();
  return Promise.all(names.map(async (name) => (await import(new URL(name, FOLDER))).default));
}
