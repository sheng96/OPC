import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { openCompanyDatabase, type CompanyDatabase } from "@opc/core/data/companyDatabase";
import { createServerNetwork } from "./network";
let db: CompanyDatabase | undefined;
let runtime: ReturnType<typeof createServerNetwork> | undefined;
let server: Server | undefined;
const originalFetch = globalThis.fetch;
afterEach(async () => { await runtime?.dispose(); db?.close(); await new Promise<void>(resolve => server ? server.close(()=>resolve()) : resolve()); runtime=undefined; db=undefined; server=undefined; });
function create() { db = openCompanyDatabase(":memory:"); runtime = createServerNetwork(db, { encrypt: value=>Buffer.from(value), decrypt: value=>value.toString() }); return runtime; }
describe("Server proxy runtime", () => {
  it("shares persistent configuration without returning plaintext credentials", async () => { const net=create(); const state=await net.api.update({ mode:"manual", protocol:"http", host:"127.0.0.1", port:7890, username:"user", password:"private", bypass:"server.local" }); expect(state.hasPassword).toBe(true); expect(JSON.stringify(net.api.get())).not.toContain("private"); expect(net.client.childEnv().NO_PROXY).toContain("127.0.0.1"); expect(net.client.childEnv().HTTP_PROXY).toContain("user:private"); });
  it("rejects unsupported SOCKS before storing a broken config", async () => { const net=create(); await expect(net.api.update({ mode:"manual", protocol:"socks5", host:"proxy", port:1080 })).rejects.toThrow("SOCKS5"); expect(net.api.get().mode).toBe("system"); });
  it("uses direct network transport and restores global fetch on disposal", async () => { const net=create(); server=createServer((_req,res)=>res.end("LOCAL")); server.listen(0,"127.0.0.1"); await once(server,"listening"); const address=server.address(); if (!address || typeof address==="string") throw new Error("server unavailable"); await net.api.update({ mode:"direct" }); expect(await (await net.client.fetch(`http://127.0.0.1:${address.port}`)).text()).toBe("LOCAL"); await net.dispose(); expect(globalThis.fetch).toBe(originalFetch); });
});
