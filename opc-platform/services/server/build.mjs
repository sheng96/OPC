import { rolldown } from 'rolldown';
import { isAbsolute, resolve } from 'node:path';

const here = import.meta.dirname;
const bundle = await rolldown({
  platform: 'node',
  input: {
    server: resolve(here, 'src/server.ts'),
    spreadsheetWorker: resolve(here, '../../packages/core/src/preview/spreadsheetWorker.ts'),
    watchdog: resolve(here, '../../packages/core/src/watchdog/child.ts'),
  },
  // Keep workspace sources in the bundle and load native/third-party modules with Node.
  external: (id) => !isAbsolute(id) && !id.startsWith('.') && !id.startsWith('@opc/'),
});
const { output } = await bundle.write({ dir: resolve(here, 'dist'), format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' });
if (output.some(chunk => chunk.type === 'chunk' && [...chunk.imports, ...chunk.dynamicImports].includes('electron'))) throw new Error('服务器后端不能依赖 Electron');
await bundle.close();
