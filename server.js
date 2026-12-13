// Local dev server with no dependencies: `node server.js`, then open
// http://localhost:3000. Serves the static files and runs /api/* the same
// way Vercel does. Reads keys from .env if present.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

if (existsSync(join(root, ".env"))) {
  for (const line of readFileSync(join(root, ".env"), "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
const handlers = {
  "/api/cg": (await import("./api/cg.js")).default,
  "/api/rpc": (await import("./api/rpc.js")).default,
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const handler = handlers[url.pathname];
  if (handler) {
    req.query = Object.fromEntries(url.searchParams);
    if (req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      req.body = raw;
    }
    return handler(req, res);
  }
  const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
  if (rel.startsWith("/api") || rel.includes(".env") || rel.startsWith("/test") || rel.startsWith("/docs")) { res.statusCode = 404; return res.end("Not found"); }
  try {
    const body = await readFile(join(root, rel));
    res.setHeader("content-type", types[extname(rel)] ?? "application/octet-stream");
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}).listen(process.env.PORT || 3000, () => console.log(`Quoted on http://localhost:${process.env.PORT || 3000}`));
