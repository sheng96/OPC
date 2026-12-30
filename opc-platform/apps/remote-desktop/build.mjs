import { build } from 'vite';
import { resolve } from 'node:path';
import { copyFile, cp, writeFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';

const here = import.meta.dirname;
const stage = resolve(here, 'dist');
const pkg = createRequire(import.meta.url)('../../package.json');
const desktopBundle = await rolldown({
  input: resolve(here, 'desktop/service.ts'), platform: 'node',
  external: id => id === 'electron' || id.startsWith('node:'),
});
await desktopBundle.write({ file: resolve(stage, 'desktopCapability.cjs'), format: 'cjs' });
await desktopBundle.close();
await build({
  configFile: false,
  root: resolve(here, '../renderer'),
  base: './',
  plugins: [react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_REMOTE_VERSION': JSON.stringify(pkg.version),
  },
  resolve: { preserveSymlinks: true, alias: { '@': resolve(here, '../renderer/src') } },
  worker: { format: 'es' },
  build: { outDir: resolve(stage, 'ui'), emptyOutDir: true, target: 'es2022', reportCompressedSize: false },
  logLevel: 'warn',
});
await copyFile(resolve(here, 'main.cjs'), resolve(stage, 'main.cjs'));
await copyFile(resolve(here, 'preload.cjs'), resolve(stage, 'preload.cjs'));
await copyFile(resolve(here, 'updater.cjs'), resolve(stage, 'updater.cjs'));
await copyFile(resolve(here, 'updatePolicy.cjs'), resolve(stage, 'updatePolicy.cjs'));
await copyFile(resolve(here, 'shortcuts.cjs'), resolve(stage, 'shortcuts.cjs'));
await copyFile(resolve(here, 'wallpaper.cjs'), resolve(stage, 'wallpaper.cjs'));
await copyFile(resolve(here, 'tray.cjs'), resolve(stage, 'tray.cjs'));
await copyFile(resolve(here, 'favicon.cjs'), resolve(stage, 'favicon.cjs'));
await copyFile(resolve(here, 'files.cjs'), resolve(stage, 'files.cjs'));
await copyFile(resolve(here, 'browserCapability.cjs'), resolve(stage, 'browserCapability.cjs'));
await copyFile(resolve(here, 'cdpBrowserCapability.cjs'), resolve(stage, 'cdpBrowserCapability.cjs'));
await copyFile(resolve(here, 'browserDetect.cjs'), resolve(stage, 'browserDetect.cjs'));
await copyFile(resolve(here, 'managedBrowserCapability.cjs'), resolve(stage, 'managedBrowserCapability.cjs'));
await copyFile(resolve(here, 'localCapabilities.cjs'), resolve(stage, 'localCapabilities.cjs'));
await copyFile(resolve(here, 'logging.cjs'), resolve(stage, 'logging.cjs'));
await copyFile(resolve(here, 'singleInstance.cjs'), resolve(stage, 'singleInstance.cjs'));
await cp(resolve(here, '../../build'), resolve(stage, 'assets'), { recursive: true });
await cp(resolve(here, '../../node_modules/pdfjs-dist/cmaps'), resolve(stage, 'ui/pdfjs/cmaps'), { recursive: true });
await cp(resolve(here, '../../node_modules/pdfjs-dist/standard_fonts'), resolve(stage, 'ui/pdfjs/standard_fonts'), { recursive: true });
await cp(resolve(here, '../../node_modules/pdfjs-dist/wasm'), resolve(stage, 'ui/pdfjs/wasm'), { recursive: true });
await copyFile(resolve(here, '../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs'), resolve(stage, 'ui/pdfjs/pdf.worker.min.mjs'));
await writeFile(resolve(stage, 'package.json'), JSON.stringify({
  name: 'buddy-remote', productName: 'Buddy Remote', version: pkg.version, main: 'main.cjs',
  author: pkg.author, description: 'Buddy Remote desktop client',
}));
