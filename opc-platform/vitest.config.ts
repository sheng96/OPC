import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Unit tests stay scoped to pure logic (tokenizer, theme math, platform
 * detection, API validation). The remote client is verified by building
 * its UI/transport checks; the shared business runtime runs in Node.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./apps/renderer/src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    include: [
      'apps/renderer/src/**/*.test.ts',
      // Components are tested by rendering to static markup (react-dom/server), which
      // needs no DOM — so a `.tsx` test is still a pure-logic test.
      'apps/renderer/src/**/*.test.tsx',
      // 本机执行器通过模拟原生依赖验证，不启动真实桌面或子进程。
      'apps/remote-desktop/desktop/**/*.test.ts',
      'apps/mobile/src/**/*.test.ts',
      'apps/mobile/src/**/*.test.tsx',
      'packages/**/src/**/*.test.ts',
      'services/**/src/**/*.test.ts',
      // Build-time helpers (proxy route detection for the OCR asset download) are
      // plain `.mjs`; they run under Node, not Electron, so they belong here too.
      'scripts/**/*.test.mjs',
    ],
    reporters: 'dot',
  },
});
