// Builds the page and serves it, for the browser tests and to try it by hand.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { build } from "../build.js";

const site = await build();
const port = Number(process.env.PORT) || 8125;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

createServer(async (request, response) => {
  // In a folder, as in GitHub Pages.
  const path = normalize(new URL(request.url, "http://localhost").pathname.replace(/^\/unbinary\//, "/"));
  try {
    const body = await readFile(join(site, path.endsWith("/") ? `${path}index.html` : path));
    response
      .writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "text/html", "Cache-Control": "no-store" })
      .end(body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, "localhost", () => console.log(`http://localhost:${port}/unbinary/`));
