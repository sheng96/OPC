import { describe, expect, it } from 'vitest';
import type { AppInfo } from '@opc/shared/ipc';
import type { RuntimeSnapshot } from '@opc/shared/domain';
import {
  buildDiagnosticsReport,
  diagnosticsFileName,
  formatDiagnosticsText,
  formatPlatformSummary,
} from './diagnosticsReport';

const app: AppInfo = {
  name: 'Buddy Remote',
  version: '0.1.4',
  platform: 'darwin',
  arch: 'arm64',
  packaged: true,
  versions: { electron: '33.0.0', chrome: '130.0.0', node: '20.18.0' },
  userDataPath: '/tmp/buddy',
};

const snapshot: RuntimeSnapshot = {
  profiles: [],
  active: { node: 'builtin-node', python: null },
  statuses: [
    {
      profileId: 'builtin-node',
      available: true,
      binary: '/usr/bin/node',
      version: '22.0.0',
    },
  ],
};

describe('diagnosticsReport', () => {
  it('生成包含客户端、服务端与 OCR 探针的报告', () => {
    const report = buildDiagnosticsReport({
      app,
      server: { hostName: 'HOME-PC', httpBaseUrl: 'https://buddy.test', tier: 'desktop' },
      runtimeSnapshot: snapshot,
      bundled: [
        {
          id: 'ocr',
          name: 'OCR',
          engine: 'onnxruntime-node · CPU',
          version: '1.0.0',
          state: 'ok',
          broken: 0,
        },
      ],
      ocr: { enabled: true, detail: 'text' },
      localBridgeAvailable: true,
    });
    expect(report.app.version).toBe('0.1.4');
    expect(report.errors).toEqual([]);
    expect(report.probes.map((item) => item.id)).toEqual([
      'client-runtime',
      'local-bridge',
      'server-connection',
      'server-runtime',
      'server-ocr',
    ]);
    expect(formatPlatformSummary('darwin', 'arm64')).toBe('macOS · Apple Silicon');
    expect(formatPlatformSummary('win32', 'x64')).toBe('Windows · x64');
    const text = formatDiagnosticsText(report);
    expect(text).toContain('App: Buddy Remote v0.1.4 (release)');
    expect(text).toContain('Server: HOME-PC · https://buddy.test · desktop');
    expect(text).toContain('[OK] server-ocr');
    expect(diagnosticsFileName(report)).toMatch(/^buddy-diagnostics-.*Z\.json$/);
  });

  it('记录失败探针和错误列表', () => {
    const report = buildDiagnosticsReport({
      app: null,
      runtimeProbeError: '运行时探测失败',
      localBridgeAvailable: false,
      bundled: [
        {
          id: 'ocr',
          name: 'OCR',
          engine: 'onnxruntime-node · CPU',
          version: '1.0.0',
          state: 'incomplete',
          broken: 2,
        },
      ],
    });
    expect(report.errors).toContain('client-runtime');
    expect(report.errors).toContain('local-bridge');
    expect(report.errors).toContain('server-runtime');
    expect(report.errors).toContain('server-ocr');
    expect(report.probes.find((item) => item.id === 'server-runtime')?.detail).toBe('运行时探测失败');
  });
});
