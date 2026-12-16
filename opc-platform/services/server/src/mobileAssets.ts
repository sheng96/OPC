import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
const mime: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".wasm": "application/wasm" };

export function createMobileAssetHandler(root = path.resolve(import.meta.dirname, "../mobile-ui")) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const raw = (req.url || "").split("?")[0]!;
    if (raw !== "/mobile" && !raw.startsWith("/mobile/")) return false;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { Allow: "GET, HEAD" }).end(); return true; }
    if (raw === "/mobile") { res.writeHead(308, { Location: "/mobile/" }).end(); return true; }
    let rel: string;
    try { rel = decodeURIComponent(raw.slice("/mobile/".length)); }
    catch { res.writeHead(400).end(); return true; }
    if (rel.includes("\\") || rel.includes("\0") || rel.split("/").some(p => p === ".." || p === ".")) { res.writeHead(400).end(); return true; }
    const html = !rel;
    if (!html && (!rel.startsWith("assets/") || !mime[path.extname(rel)])) { res.writeHead(404).end(); return true; }
    try {
      const realRoot = await realpath(root);
      const file = await realpath(path.resolve(realRoot, html ? "index.html" : rel));
      if (!file.startsWith(realRoot + path.sep)) { res.writeHead(403).end(); return true; }
      if (!(await stat(file)).isFile()) { res.writeHead(404).end(); return true; }
      const data = await readFile(file);
      if (html) {
        const hashes = [...data.toString().matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`);
        res.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self' ${hashes.join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: wss:; media-src 'self' blob: data: https:; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`);
      }
      res.writeHead(200, { "Content-Type": html ? "text/html; charset=utf-8" : mime[path.extname(rel)]!, "Content-Length": data.length, "Cache-Control": html ? "no-store" : "public, max-age=31536000, immutable" });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch { res.writeHead(404).end(); }
    return true;
  };
}
