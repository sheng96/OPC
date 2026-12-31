import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import JSZip from 'jszip';

const root = resolve(import.meta.dirname, '../..');
const mobile = process.argv.includes('--with-mobile');
const archive = new JSZip();

async function add(file, source = file) {
  archive.file(file, await readFile(resolve(root, source)));
}

// Only traverse source and bundled skill trees, never the working directory or service data.
async function tree(dir) {
  for (const entry of await readdir(resolve(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ['node_modules', '__pycache__', 'dist'].includes(entry.name)) continue;
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) await tree(file);
    else if (entry.isFile() && !/[.](?:test[.][cm]?[jt]sx?|pyc|sqlite.*|db.*|pem|key|keystore|jks)$/i.test(entry.name)) {
      await add(file);
    }
  }
}

await add('LICENSE', '../LICENSE');
for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'tsconfig.base.json']) {
  await add(file);
}
for (const file of ['Dockerfile', 'Dockerfile.dockerignore', 'compose.yaml', '.env.example', 'admin.mjs',
  'check-deps.mjs', 'build.mjs', 'README.md', 'tsconfig.json']) {
  await add('services/server/' + file);
}
for (const file of ['fetch-ocr-assets.mjs', 'ocr-proxy.mjs', 'prepare-server-manifest.mjs']) await add('scripts/' + file);
for (const pkg of ['core', 'shared', 'remote-protocol']) {
  await add('packages/' + pkg + '/package.json');
  await add('packages/' + pkg + '/tsconfig.json');
  await tree('packages/' + pkg + '/src');
}
await tree('services/server/src');
await tree('resources/skills');
await tree('resources/skill-packs');
if (existsSync(resolve(root, 'resources/ocr/models'))) await tree('resources/ocr');
if (mobile) {
  await add('services/server/build-mobile.mjs');
  for (const file of ['index.html', 'package.json', 'tsconfig.json']) await add('apps/mobile/' + file);
  await tree('apps/mobile/src');
}

const output = resolve(root, 'release', mobile ? 'Buddy-Server-With-Mobile.zip' : 'Buddy-Server.zip');
await mkdir(resolve(root, 'release'), { recursive: true });
await writeFile(output, await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(output);
