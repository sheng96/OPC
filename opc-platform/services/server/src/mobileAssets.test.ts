import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createMobileAssetHandler } from "./mobileAssets";
let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "buddy-mobile-assets-")); await mkdir(path.join(root, "assets")); await writeFile(path.join(root,"index.html"), "<html><script>window.test = 1</script></html>"); await writeFile(path.join(root,"assets/app.js"), "test"); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
async function request(url: string, method = "GET") {
  const state = { status: 0, headers: {} as Record<string, unknown>, body: undefined as unknown };
  const res = { setHeader(name: string, value: unknown) { state.headers[name] = value; }, writeHead(status: number, headers?: Record<string, unknown>) { state.status = status; Object.assign(state.headers, headers); return this; }, end(body?: unknown) { state.body = body; return this; } };
  const handled = await createMobileAssetHandler(root)({ url, method } as IncomingMessage, res as unknown as ServerResponse);
  return { ...state, handled };
}
describe("Server mobile assets", () => {
  it("serves only a public mobile shell, with CSP hash and nosniff", async () => { const res = await request("/mobile/"); expect(res.status).toBe(200); expect(res.headers["Content-Security-Policy"]).toContain("sha256-"); expect(res.headers["Cache-Control"]).toBe("no-store"); expect(res.headers["X-Content-Type-Options"]).toBe("nosniff"); });
  it("serves typed compiled assets and HEAD without a body", async () => { const res = await request("/mobile/assets/app.js", "HEAD"); expect(res.status).toBe(200); expect(res.headers["Content-Type"]).toContain("javascript"); expect(res.headers["Content-Length"]).toBe(4); expect(res.body).toBeUndefined(); });
  it("redirects to the trailing slash and ignores API requests", async () => { expect((await request("/mobile")).headers.Location).toBe("/mobile/"); expect((await request("/api/health")).handled).toBe(false); });
  it("rejects traversal, hidden files, unknown assets and invalid methods", async () => { for(const url of ["/mobile/assets/%2e%2e/index.html", "/mobile/assets/%5csecret", "/mobile/assets/%00x"]) expect((await request(url)).status).toBe(400); for(const url of ["/mobile/.env", "/mobile/assets/private.json"]) expect((await request(url)).status).toBe(404); expect((await request("/mobile/", "POST")).status).toBe(405); });
});
