// Makes the page in _site. Its worker is one script, with the files of ../src and ../formats that it uses. They are the
// same as the ones of the command line, except for one thing: what they import from Node.js comes from page/node.
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { folderOf, makePage } from "./head.js";
import { TEXTS } from "./i18n.js";
import { samples } from "./sample.js";

const ROOT = join(import.meta.dirname, "..");
const SITE = join(ROOT, "_site");
const IMPORT = /^import (?:(?:(\w+)|\{([^}]*)\}) from )?"([^"]+)";$/gm;
const EXPORT = /^export (?:default |(?:const|class|(?:async )?function\*?) (\w+))/gm;

export async function build() {
  await rm(SITE, { recursive: true, force: true });
  // The page cannot make a request, not even for its own files. So the worker and the examples come inside scripts.
  const code = await bundle("page/worker.js");
  const files = [...samples()].map(({ name, bytes }) => `  ${JSON.stringify(name)}: "${bytes.toString("base64")}",\n`);
  const made = {
    "page/worker-code.js": `export default ${JSON.stringify(code)};\n`,
    "page/examples.js": `export default {\n${files.join("")}};\n`,
  };
  for (const [file, content] of Object.entries(made)) await write(file, content);
  for (const file of await withImports("page/app.js", made)) {
    if (!(file in made)) await write(file, await readFile(join(ROOT, file), "utf8"));
  }
  await cp(join(ROOT, "page/style.css"), join(SITE, "style.css"));
  const template = await readFile(join(ROOT, "page/index.html"), "utf8");
  for (const lang of Object.keys(TEXTS)) {
    await write(`${folderOf(lang)}index.html`, makePage(template, lang));
    await cp(join(ROOT, `page/share-${lang}.png`), join(SITE, `share-${lang}.png`));
  }
  return SITE;
}

// Joins a file and all that it imports in one script. Each one is a function that returns what the file exports.
export async function bundle(entry) {
  const ids = (await readdir(join(ROOT, "formats"))).filter((name) => name.endsWith(".js")).sort();
  // A browser cannot read a folder, so this takes the place of src/formats.js.
  const list = ids.map((name, index) => `import format${index} from "../formats/${name}";\n`).join("");
  const made = {
    "page/formats.js": `${list}\nexport default [${ids.map((_, index) => `format${index}`).join(", ")}];\n`,
  };

  const names = new Map();
  const parts = [];
  for (const file of await withImports(entry, made)) {
    const code = made[file] ?? (await readFile(join(ROOT, file), "utf8"));
    const takeImport = (_, whole, some, target) => {
      const from = names.get(resolve(file, target));
      const wanted = whole ? [["default", whole]] : readNames(some);
      const missing = wanted.find(([name]) => !from.exports.includes(name));
      if (missing) throw new Error(`${file} imports ${missing[0]}, which ${target} does not have`);
      const locals = wanted.map(([name, local = name]) => `${name}: ${local}`);
      return locals.length > 0 ? `const { ${locals.join(", ")} } = ${from.id};` : "";
    };
    const inside = code
      .replace(IMPORT, takeImport)
      .replace(EXPORT, (text, name) => (name ? text.replace("export ", "") : "const isDefault = "));
    const exports = [...code.matchAll(EXPORT)].map(([, name]) => name ?? "default");
    const id = `file${names.size}`;
    names.set(file, { id, exports });
    const values = exports.map((name) => (name === "default" ? "default: isDefault" : name));
    parts.push(`// ${file}\nconst ${id} = (() => {\n${inside}\nreturn { ${values.join(", ")} };\n})();\n`);
  }
  return parts.join("\n");
}

// "a, b as c" as [["a"], ["b", "c"]].
function readNames(list = "") {
  const names = list.split(",").map((name) => name.trim().split(" as "));
  return names.filter(([name]) => name);
}

// The file and the ones that it needs, each one after its own.
async function withImports(entry, made) {
  const done = new Set();
  const open = new Set();
  const visit = async (file) => {
    if (done.has(file)) return;
    if (open.has(file)) throw new Error(`${file} imports itself through others`);
    open.add(file);
    const code = made[file] ?? (await readFile(join(ROOT, file), "utf8"));
    for (const [, , , target] of code.matchAll(IMPORT)) await visit(resolve(file, target));
    done.add(file);
  };
  await visit(entry);
  return [...done];
}

const resolve = (file, target) =>
  target.startsWith("node:") ? `page/node/${target.slice(5)}.js` : posix.join(dirname(file), target);

async function write(file, content) {
  await mkdir(dirname(join(SITE, file)), { recursive: true });
  await writeFile(join(SITE, file), content);
}

if (process.argv[1] === import.meta.filename) await build();
