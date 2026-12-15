import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../..");
const INDEX_DIR = path.join(ROOT, "search_index/nz");
const BUNDLE_PATH = path.join(
  ROOT,
  "packages/web-component/dist/nz-address-search.bundle.js",
);
const HTML_PATH = path.join(import.meta.dir, "index.html");

const ALLOWED_INDEX_FILES = new Set([
  "road_names.bin",
  "corridors.bin",
  "suburbs.bin",
  "strings.bin",
  "numbers.bin",
  "manifest.json",
]);

const port = Number(process.env.PORT || 4173);

const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(Bun.file(HTML_PATH), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (url.pathname === "/nz-address-search.bundle.js") {
      return new Response(Bun.file(BUNDLE_PATH), {
        headers: { "Content-Type": "text/javascript; charset=utf-8" },
      });
    }

    if (url.pathname.startsWith("/index-data/")) {
      const fileName = url.pathname.slice("/index-data/".length);
      if (!ALLOWED_INDEX_FILES.has(fileName)) {
        return new Response("Not found", { status: 404 });
      }
      const file = Bun.file(path.join(INDEX_DIR, fileName));
      if (!(await file.exists())) {
        return new Response("Missing index file", { status: 404 });
      }

      const contentType = fileName.endsWith(".json")
        ? "application/json; charset=utf-8"
        : "application/octet-stream";

      const rangeHeader = req.headers.get("range");
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          return new Response("Invalid Range", { status: 416 });
        }
        const start = Number.parseInt(match[1], 10);
        const end = match[2]
          ? Math.min(Number.parseInt(match[2], 10), file.size - 1)
          : file.size - 1;
        if (start >= file.size || start > end) {
          return new Response("Range Not Satisfiable", { status: 416 });
        }
        return new Response(file.slice(start, end + 1), {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Range": `bytes ${start}-${end}/${file.size}`,
            "Content-Length": String(end - start + 1),
            "Accept-Ranges": "bytes",
          },
        });
      }

      return new Response(file, {
        headers: {
          "Content-Type": contentType,
          "Accept-Ranges": "bytes",
        },
      });
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`Vanilla HTML demo running at http://localhost:${server.port}/`);
