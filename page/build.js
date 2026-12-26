// Copies the page to _site, with the files of ../src and ../formats that it uses. They are the same as the ones of the
// command line, except for one thing: what they import from Node.js comes from page/node.
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative } from "node:path";
import { samples } from "./sample.js";

const ROOT = join(import.meta.dirname, "..");
const SITE = join(ROOT, "_site");
const IMPORT = /^(?:import|export) (?:(?:\w+|\* as \w+|\{[^}]*\}) from )?"([^"]+)";$/gm;

export async function build() {
  await rm(SITE, { recursive: true, force: true });
  const ids = (await readdir(join(ROOT, "formats"))).filter((name) => name.endsWith(".js")).sort();
  // A browser cannot read a folder, so this takes the place of src/formats.js.
  const list = ids.map((name, index) => `import format${index} from "../formats/${name}";\n`).join("");
  await write("page/formats.js", `${list}\nexport default [${ids.map((_, index) => `format${index}`).join(", ")}];\n`);

  const seen = new Set(["page/formats.js"]);
  const pending = ["page/app.js", "page/worker.js", ...ids.map((name) => `formats/${name}`)];
  while (pending.length > 0) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const code = await readFile(join(ROOT, file), "utf8");
    const changed = code.replace(IMPORT, (whole, target) => {
      const path = target.startsWith("node:") ? `page/node/${target.slice(5)}.js` : posix.join(dirname(file), target);
      pending.push(path);
      const name = relative(dirname(file), path).replaceAll("\\", "/");
      return whole.replace(`"${target}"`, `"${name.startsWith(".") ? name : `./${name}`}"`);
    });
    await write(file, changed);
  }
  // The page cannot make a request, not even for its own files, so the examples come inside a script.
  const files = [...samples()].map(({ name, bytes }) => `  ${JSON.stringify(name)}: "${bytes.toString("base64")}",\n`);
  await write("page/examples.js", `export default {\n${files.join("")}};\n`);
  for (const name of ["index.html", "style.css"]) await cp(join(ROOT, "page", name), join(SITE, name));
  return SITE;
}

async function write(file, content) {
  await mkdir(dirname(join(SITE, file)), { recursive: true });
  await writeFile(join(SITE, file), content);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) await build();
