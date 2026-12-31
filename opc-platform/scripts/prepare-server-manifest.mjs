import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function createDependencyManifest(packageJson) {
  const manifest = { ...packageJson };
  // 安装阶段不需要应用版本，构建源码前会恢复原始 package.json。
  delete manifest.version;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    throw new Error('需要提供原始 package.json 路径和依赖清单输出路径');
  }
  const packageJson = JSON.parse(readFileSync(input, 'utf8'));
  writeFileSync(output, createDependencyManifest(packageJson));
}
