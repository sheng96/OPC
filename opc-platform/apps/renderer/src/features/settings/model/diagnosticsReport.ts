import type {
  AppInfo,
  DiagnosticsReport,
  DiagnosticsServerInfo,
  ProbeResult,
  ProbeStatus,
} from '@opc/shared/ipc';
import type { BundledRuntime, RuntimeSnapshot } from '@opc/shared/domain';
import type { OcrSettings } from '@opc/shared/ocr';

export interface DiagnosticsReportInput {
  app: AppInfo | null;
  server?: DiagnosticsServerInfo;
  runtimeSnapshot?: RuntimeSnapshot | null;
  runtimeError?: string | null;
  runtimeProbeError?: string | null;
  bundled?: BundledRuntime[] | null;
  ocr?: OcrSettings | null;
  localBridgeAvailable?: boolean;
}

export function formatPlatformSummary(platform?: string, arch?: string): string {
  const os =
    platform === 'win32'
      ? 'Windows'
      : platform === 'darwin'
        ? 'macOS'
        : platform === 'linux'
          ? 'Linux'
          : (platform ?? '—');
  if (!arch) return os;
  if (platform === 'darwin' && arch === 'arm64') return 'macOS · Apple Silicon';
  if (platform === 'darwin' && arch === 'x64') return 'macOS · Intel';
  return `${os} · ${arch}`;
}

function probe(id: string, title: string, status: ProbeStatus, detail: string): ProbeResult {
  return { id, title, status, detail };
}

export function buildDiagnosticsReport(input: DiagnosticsReportInput): DiagnosticsReport {
  const { app } = input;
  const probes: ProbeResult[] = [];

  if (app) {
    probes.push(
      probe(
        'client-runtime',
        '客户端运行环境',
        'ok',
        `${app.name} v${app.version} · ${formatPlatformSummary(app.platform, app.arch)} · Electron ${app.versions.electron} · Chromium ${app.versions.chrome} · Node ${app.versions.node}`,
      ),
    );
  } else {
    probes.push(probe('client-runtime', '客户端运行环境', 'failed', '无法获取客户端应用信息'));
  }

  probes.push(
    input.localBridgeAvailable
      ? probe('local-bridge', '本机能力桥接', 'ok', '本机 IPC、文件与更新能力可用')
      : probe('local-bridge', '本机能力桥接', 'failed', '未检测到本机 IPC 桥接，本机文件与更新能力不可用'),
  );

  if (input.server?.httpBaseUrl) {
    probes.push(
      probe(
        'server-connection',
        '服务器连接',
        'ok',
        `${input.server.hostName ?? 'Buddy Server'} · ${input.server.httpBaseUrl}${input.server.tier ? ` · ${input.server.tier}` : ''}`,
      ),
    );
  } else {
    probes.push(probe('server-connection', '服务器连接', 'skipped', '当前未记录服务器连接地址'));
  }

  if (input.runtimeError || input.runtimeProbeError) {
    probes.push(
      probe(
        'server-runtime',
        '服务端运行时',
        'failed',
        input.runtimeProbeError ?? input.runtimeError ?? '运行时探测失败',
      ),
    );
  } else if (input.runtimeSnapshot) {
    const ready = input.runtimeSnapshot.statuses.filter((status) => status.available);
    const activeEntries = Object.entries(input.runtimeSnapshot.active)
      .filter(([, value]) => Boolean(value))
      .map(([kind, value]) => `${kind}=${value}`);
    probes.push(
      probe(
        'server-runtime',
        '服务端运行时',
        'ok',
        `活动：${activeEntries.length > 0 ? activeEntries.join(', ') : '内置默认'} · 已就绪 ${ready.length}/${input.runtimeSnapshot.statuses.length}`,
      ),
    );
  } else {
    probes.push(probe('server-runtime', '服务端运行时', 'skipped', '尚未获取运行时快照'));
  }

  const bundled = input.bundled ?? [];
  const brokenBundled = bundled.filter((item) => item.state !== 'ok');
  const ocrBundled = bundled.find((item) => item.id === 'ocr');
  if (brokenBundled.length > 0) {
    probes.push(
      probe(
        'server-ocr',
        '服务端文字识别（OCR）',
        'failed',
        brokenBundled
          .map((item) => `${item.id} ${item.state}（缺失 ${item.broken} 个文件）`)
          .join('；'),
      ),
    );
  } else if (ocrBundled || input.ocr) {
    const details = [
      ocrBundled ? `${ocrBundled.engine} ${ocrBundled.version} · ${ocrBundled.state}` : '',
      input.ocr ? `OCR ${input.ocr.enabled ? '已开启' : '已关闭'} · 输出 ${input.ocr.detail}` : '',
    ].filter(Boolean);
    probes.push(
      probe('server-ocr', '服务端文字识别（OCR）', 'ok', details.join(' · ') || 'OCR 已就绪'),
    );
  } else {
    probes.push(probe('server-ocr', '服务端文字识别（OCR）', 'skipped', '尚未获取 OCR 状态'));
  }

  return {
    generatedAt: new Date().toISOString(),
    app: app ?? {
      name: 'Buddy Remote',
      version: '—',
      platform: 'linux',
      versions: { electron: '', chrome: '', node: '' },
      userDataPath: '',
    },
    ...(input.server ? { server: input.server } : {}),
    probes,
    errors: probes.filter((item) => item.status === 'failed').map((item) => item.id),
  };
}

export function formatDiagnosticsText(report: DiagnosticsReport): string {
  const app = report.app;
  const header = [
    `App: ${app.name} v${app.version} (${app.packaged ? 'release' : 'dev'})`,
    `OS: ${formatPlatformSummary(app.platform, app.arch)}`,
    `Runtime: Electron ${app.versions.electron} · Chrome ${app.versions.chrome} · Node ${app.versions.node}`,
    ...(report.server?.httpBaseUrl
      ? [
          `Server: ${report.server.hostName ?? 'Buddy Server'} · ${report.server.httpBaseUrl}${report.server.tier ? ` · ${report.server.tier}` : ''}`,
        ]
      : []),
    `CheckedAt: ${report.generatedAt}`,
    '',
    'Probes:',
  ];
  const lines = report.probes.map(
    (item) => `- [${item.status.toUpperCase()}] ${item.id} (${item.durationMs ?? 0}ms): ${item.detail}`,
  );
  return [...header, ...lines].join('\n');
}

export function diagnosticsFileName(report: DiagnosticsReport): string {
  const stamp = report.generatedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `buddy-diagnostics-${stamp}.json`;
}
