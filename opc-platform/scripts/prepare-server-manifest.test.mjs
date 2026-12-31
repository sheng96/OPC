import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDependencyManifest } from './prepare-server-manifest.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('服务器镜像依赖缓存', () => {
  it('仅发布版本号变化时生成完全相同的依赖清单，原始清单仍保留版本号', () => {
    const release = { ...pkg, version: '1.2.3' };
    const next = { ...pkg, version: '1.2.4-rc.1' };
    expect(createDependencyManifest(release)).toBe(createDependencyManifest(next));
    expect(release.version).toBe('1.2.3');
    expect(next.version).toBe('1.2.4-rc.1');
  });

  it('完整保留安装配置，实际依赖、工具版本或原生模块策略变化时缓存失效', () => {
    const manifest = createDependencyManifest(pkg);
    expect({ ...JSON.parse(manifest), version: pkg.version }).toEqual(pkg);
    for (const change of [
      { dependencies: { ...pkg.dependencies, 'better-sqlite3': '99.0.0' } },
      { devDependencies: { ...pkg.devDependencies, rolldown: '99.0.0' } },
      { packageManager: 'pnpm@99.0.0' },
      { pnpm: { ...pkg.pnpm, onlyBuiltDependencies: [] } },
    ]) {
      expect(createDependencyManifest({ ...pkg, ...change })).not.toBe(manifest);
    }
  });
});
