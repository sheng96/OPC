import { build } from "vite";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
const here = import.meta.dirname;
await build({
  configFile: false, root: resolve(here, "../../apps/mobile"), base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { preserveSymlinks: true, alias: { "@mobile": resolve(here, "../../apps/mobile/src") } },
  build: { outDir: resolve(here, "mobile-ui"), emptyOutDir: true, target: "es2022", reportCompressedSize: false },
  logLevel: "warn",
});
