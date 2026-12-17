import { startVitest } from "vitest/node";
import { resolve } from "node:path";
const ctx = await startVitest("test", process.argv.slice(2), {
  config: false, pool: "threads", watch: false, reporters: ["dot"],
  setupFiles: [resolve("vitest.setup.ts")],
  include: ["packages/core/src/**/*.test.ts", "services/**/src/**/*.test.ts", "scripts/**/*.test.mjs", "apps/renderer/src/**/*.test.ts", "apps/renderer/src/**/*.test.tsx", "apps/mobile/src/**/*.test.ts", "apps/mobile/src/**/*.test.tsx"],
}, { resolve: { preserveSymlinks: true, alias: { "@": resolve("apps/renderer/src") } } });
if (!ctx) throw new Error("Vitest unavailable");
const failed = ctx.state.getUnhandledErrors().length || ctx.state.getFiles().some(f => f.result?.state === "fail");
await ctx.close();
process.exitCode = failed ? 1 : 0;
