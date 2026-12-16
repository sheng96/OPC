import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? sources(file) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [file] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const imports: string[] = [];
  const ast = ts.createSourceFile('boundary.ts', source, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push(node.moduleSpecifier.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push(node.argument.literal.text);
    } else if (ts.isCallExpression(node) && (
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      ts.isIdentifier(node.expression) && node.expression.text === 'require' ||
      ts.isCallExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'createRequire'
    )) {
      const first = node.arguments[0];
      if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) imports.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return imports;
}

describe('core runtime dependency boundary', () => {
  it('recognizes real imports without treating comments, strings, or union types as code', () => {
    const source = [
      "import native from 'electron';",
      "import type { X } from '../main/x';",
      "import 'electron';",
      "export { X } from '../main/x';",
      "const native = import('electron');",
      "type Native = import('electron').X;",
      "const other = require('electron');",
      "const nested = createRequire(import.meta.url)('electron');",
      "type Source = 'manual' | 'import' | 'task';",
      "// import 'ignored-comment';",
      "const text = \"import 'ignored-string';\";",
    ].join('\n');
    expect(importSpecifiers(source)).toEqual(['electron', '../main/x', 'electron', '../main/x', 'electron', 'electron', 'electron', 'electron']);
  });

  it('contains no Electron or desktop imports, including dynamic imports', () => {
    const root = fileURLToPath(new URL('.', import.meta.url));
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; dependencies: Record<string, string> };
    const allowedPackages = new Set([manifest.name, ...Object.keys(manifest.dependencies)]);
    const violations: string[] = [];
    for (const file of sources(root)) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('.')) {
          const relative = path.relative(root, path.resolve(path.dirname(file), specifier));
          if (relative.startsWith('..') || path.isAbsolute(relative)) violations.push(`${file}: ${specifier}`);
        } else if (!specifier.startsWith('node:')) {
          const packageName = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!;
          if (packageName === 'electron' || packageName === 'electron-updater' || packageName === '@opc/main' || !allowedPackages.has(packageName)) violations.push(`${file}: ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
