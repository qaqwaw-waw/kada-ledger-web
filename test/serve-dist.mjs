import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv[2] || path.resolve(here, "..", "dist");
const prefix = process.argv[3] || "/";
const port = Number(process.argv[4] || 4173);
const root = path.resolve(rootArg);
const mime = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png", ".woff2": "font/woff2", ".md": "text/markdown; charset=utf-8"
};
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); } catch { res.writeHead(400); res.end("bad request"); return; }
  if (!pathname.startsWith(prefix)) { res.writeHead(404); res.end("not found"); return; }
  let rel = pathname.slice(prefix.length);
  if (!rel || rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403); res.end("forbidden"); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("not found"); return; }
    const ext = path.extname(file);
    const compressible = /^(\.html|\.css|\.js|\.json|\.webmanifest)$/.test(ext);
    const gzip = compressible && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
    const compressed = gzip ? zlib.gzipSync(fs.readFileSync(file), { level: 9 }) : null;
    const headers = {
      "content-type": mime[ext] || "application/octet-stream",
      "content-length": compressed ? compressed.length : st.size,
      "cache-control": ext === ".js" && path.basename(file) === "sw.js" ? "no-cache" : "public, max-age=300",
      "vary": "Accept-Encoding",
      "service-worker-allowed": prefix
    };
    if (gzip) headers["content-encoding"] = "gzip";
    res.writeHead(200, headers);
    if (req.method === "HEAD") { res.end(); return; }
    if (compressed) { res.end(compressed); return; }
    fs.createReadStream(file).pipe(res);
  });
});
server.listen(port, "127.0.0.1", () => console.log(`serving ${root} at http://127.0.0.1:${port}${prefix}`));
