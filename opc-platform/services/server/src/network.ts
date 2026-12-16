import { Agent, EnvHttpProxyAgent, type Dispatcher } from "undici";
import { createNetworkClient } from "@opc/core/network/networkClient";
import { NetworkProxyService, type SecretCipher } from "@opc/core/network/proxyService";
import { proxyEnvironment, type ResolvedProxy } from "@opc/core/network/proxyConfig";
import type { CompanyDatabase } from "@opc/core/data/companyDatabase";

export function createServerNetwork(db: CompanyDatabase, cipher: SecretCipher) {
  const originalFetch = globalThis.fetch;
  const inherited = { ...process.env };
  let dispatcher: Dispatcher | undefined;
  let current: ResolvedProxy | undefined;
  const retired: Dispatcher[] = [];
  let disposed = false;
  function childEnv(base: NodeJS.ProcessEnv) {
    const env = { ...base };
    if (!current || current.mode === "system") return env;
    for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"]) delete env[key];
    if (current.mode === "manual") for (const [key,value] of Object.entries(proxyEnvironment(current))) { if (value !== null) env[key] = value; }
    return env;
  }
  function agent(config: ResolvedProxy): Dispatcher {
    if (config.mode === "direct") return new Agent();
    if (config.mode === "manual" && config.protocol === "socks5") throw new Error("服务器的 Node 代理暂不支持 SOCKS5；请使用 HTTP(S) 代理。");
    const env = config.mode === "manual" ? proxyEnvironment(config) : inherited;
    const bypass = ["localhost", "127.0.0.1", "::1", env.NO_PROXY || env.no_proxy || ""].join(",");
    return new EnvHttpProxyAgent({ httpProxy: env.HTTP_PROXY || env.http_proxy || undefined, httpsProxy: env.HTTPS_PROXY || env.https_proxy || undefined, noProxy: bypass });
  }
  const proxy = new NetworkProxyService(db, { cipher, apply: async (config) => {
    const next = agent(config);
    if (dispatcher) retired.push(dispatcher);
    dispatcher = next; current = config;
  } });
  const initial = proxy.resolve(); dispatcher = agent(initial); current = initial;
  const fetch: typeof globalThis.fetch = (input, init) => originalFetch(input, { ...init, dispatcher } as RequestInit);
  // Model SDKs also use global fetch. Restore it on teardown rather than stacking transports.
  globalThis.fetch = fetch;
  const client = createNetworkClient({ fetch, childEnv });
  return { client, proxy,
    api: { get: () => proxy.get(), update: async (raw: unknown) => { const validation = agent(proxy.candidate(raw)); await validation.close(); return proxy.update(raw); },
      test: async (raw: unknown) => {
        const started = Date.now(); const candidate = agent(proxy.candidate(raw));
        try { const res = await originalFetch("https://www.gstatic.com/generate_204", { dispatcher: candidate, signal: AbortSignal.timeout(10000) } as RequestInit); return { ok: res.ok, message: `HTTP ${res.status}`, durationMs: Date.now()-started }; }
        catch(error) { return { ok: false, message: error instanceof Error ? error.message : String(error), durationMs: Date.now()-started }; }
        finally { await candidate.close(); }
      },
    },
    async dispose() { if (disposed) return; disposed = true; if (globalThis.fetch === fetch) globalThis.fetch = originalFetch; await Promise.all([dispatcher, ...retired].filter((value): value is Dispatcher => !!value).map(value=>value.close())); },
  };
}
