import type { TaskOutputSpec } from './domain';

export interface PartitionedArtifacts<T> {
  deliverables: T[];
  intermediate: T[];
}

const INTERMEDIATE_DIRS = new Set([
  'inputs',
  'work',
  '_work',
  'tmp',
  'temp',
  'browser',
  'node_modules',
  '__pycache__',
  'venv',
  'cache',
]);

const PROBE_FILE_PATTERN = /^(?:test|tiny|tmp|debug|probe|sample)(?:[._-].*|\.[a-z0-9]+)$/i;
const TEMP_FILE =
  /^(?:~\$|(?:temp|preview|screenshot|raw[_-]data)[._-])|[._-]preview\.|\.(?:log|tmp|temp|bak|part|pyc|pyo|swp|crdownload)$/i;
const SCRIPT_FILE = /\.(?:pyw?|[cm]?[jt]sx?|ps1|bat|cmd|sh|bash|zsh|vbs|rb|pl)$/i;

function normalizeRelPath(relPath: string): string {
  return relPath
    .trim()
    .replaceAll('\\', '/')
    .replace(/\/+/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function baseNameOf(relPath: string): string {
  const slash = relPath.lastIndexOf('/');
  return slash >= 0 ? relPath.slice(slash + 1) : relPath;
}

function isInOutputDir(lowerRel: string): boolean {
  return lowerRel.startsWith('output/') || lowerRel.startsWith('outputs/');
}

function isIntermediatePath(relPath: string): boolean {
  if (!relPath) return true;
  const segments = relPath.toLowerCase().split('/');
  const base = segments.pop()!;
  return (
    segments.some((seg) => seg.startsWith('.') || INTERMEDIATE_DIRS.has(seg)) ||
    base.startsWith('.') ||
    PROBE_FILE_PATTERN.test(base) ||
    TEMP_FILE.test(base)
  );
}

/**
 * Separates final deliverable artifacts (`output/`, `outputs/`, or explicitly declared
 * contract outputs; falling back to non-intermediate files when neither exists) from
 * intermediate workspace files (`work/`, `_work/`, `tmp/`, `browser/`, temp probes).
 */
export function partitionTaskArtifacts<
  T extends { relPath: string; matchedOutput?: string; bytes?: number },
>(artifacts: readonly T[], declaredOutputs?: readonly TaskOutputSpec[]): PartitionedArtifacts<T> {
  const declaredExactSet = new Set<string>();
  for (const output of Array.isArray(declaredOutputs) ? declaredOutputs : []) {
    if (output?.kind !== 'file' || typeof output.path !== 'string') continue;
    const norm = normalizeRelPath(output.path);
    if (!norm) continue;
    const lower = norm.toLowerCase();
    declaredExactSet.add(lower);
  }

  const primary = new Set<T>();
  const fallback = new Set<T>();
  const byName = new Map<string, T[]>();
  const byPath = new Map<string, T>();
  const matched = new Set<string>();
  for (const artifact of artifacts) {
    if (artifact.bytes === 0) continue;
    const lower = normalizeRelPath(artifact.relPath).toLowerCase();
    const mapped = artifact.matchedOutput && normalizeRelPath(artifact.matchedOutput).toLowerCase();
    // 明确交付的脚本、截图等优先于目录和文件名规则，改派后不沿用失效的映射。
    const declared = declaredExactSet.has(lower) ? lower : mapped;
    if (declared && declaredExactSet.has(declared)) {
      primary.add(artifact);
      matched.add(declared);
      continue;
    }
    if (isInOutputDir(lower)) byPath.set(lower, artifact);
    if (isIntermediatePath(lower)) continue;
    const name = baseNameOf(lower);
    const candidates = byName.get(name) ?? [];
    candidates.push(artifact);
    byName.set(name, candidates);
    if (SCRIPT_FILE.test(name)) continue;
    if (isInOutputDir(lower)) primary.add(artifact);
    else fallback.add(artifact);
  }

  // 老任务未记录验收映射时，先兼容两种输出目录，再尝试唯一的同名文件。
  for (const path of declaredExactSet) {
    if (matched.has(path)) continue;
    if (isInOutputDir(path)) {
      const alternate = path.startsWith('outputs/') ? 'output/' : 'outputs/';
      const file = byPath.get(alternate + path.slice(path.indexOf('/') + 1));
      if (file) {
        primary.add(file);
        continue;
      }
    }
    const candidates = byName.get(baseNameOf(path));
    if (candidates?.length === 1) primary.add(candidates[0]!);
  }

  // 声明过的交付物被删掉后，不能把剩下的草稿自动提升为成品。
  const visible = primary.size || declaredExactSet.size ? primary : fallback;
  const deliverables: T[] = [];
  const intermediate: T[] = [];
  for (const file of artifacts) (visible.has(file) ? deliverables : intermediate).push(file);
  return { deliverables, intermediate };
}
