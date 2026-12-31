import { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AppInfo, DiagnosticsReport } from '@opc/shared/ipc';
import type { BundledRuntime, RuntimeSnapshot } from '@opc/shared/domain';
import type { OcrSettings } from '@opc/shared/ocr';
import { useAppUpdates } from '@/features/updates/model/useAppUpdates';
import {
  buildDiagnosticsReport,
  diagnosticsFileName,
  formatDiagnosticsText,
} from '../../model/diagnosticsReport';
import { ServerContext } from '@/remote/ServerConnection';
import { buttonClass, PageHeader, Section, Toggle } from '../kit';

export function AboutPage() {
  const { t, i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const session = useContext(ServerContext);
  const serverHostName = session?.connection.host?.hostName ?? undefined;
  const serverHttpBaseUrl = session?.connection.activeEndpoint?.httpBaseUrl ?? undefined;
  const serverTier = session?.connection.tier ?? undefined;
  const connectionEpoch = session?.connection.connectionEpoch;
  const [version, setVersion] = useState('…');
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [checkingDiagnostics, setCheckingDiagnostics] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);
  const [diagnosticsNotice, setDiagnosticsNotice] = useState<string | null>(null);
  useEffect(() => {
    void window.opc?.app.getInfo().then(info => setVersion(info.version)).catch(() => setVersion('—'));
  }, []);

  const updatesSupported = Boolean(window.opcRemoteLocal?.updates);
  const platform = window.opcRemoteLocal?.platform;
  const snapshot = useAppUpdates((state) => state.snapshot);
  const actionError = useAppUpdates((state) => state.actionError);
  const check = useAppUpdates((state) => state.check);
  const download = useAppUpdates((state) => state.download);
  const install = useAppUpdates((state) => state.install);
  const setAutoCheck = useAppUpdates((state) => state.setAutoCheck);
  const openReleasePage = useAppUpdates((state) => state.openReleasePage);

  const state = snapshot?.state ?? 'idle';
  const availableVersion = snapshot?.availableVersion;
  const downloading = state === 'downloading';
  const ready = state === 'ready';
  const progress = Math.max(0, Math.min(100, snapshot?.progress ?? 0));
  const errorText = actionError ?? snapshot?.error;
  const statusText =
    state === 'checking'
      ? t('updates.status.checking')
      : state === 'available' && availableVersion
        ? t('updates.status.available', { version: availableVersion })
        : state === 'up-to-date'
          ? t('updates.status.upToDate')
          : state === 'downloading' && availableVersion
            ? t('updates.status.downloading', { version: availableVersion })
            : state === 'ready' && availableVersion
              ? t('updates.status.ready', { version: availableVersion })
              : state === 'error'
                ? t('updates.status.error')
                : t('updates.status.idle');
  const readyHintKey =
    snapshot?.installMode === 'manual-dmg'
      ? 'updates.readyHint.mac'
      : snapshot?.installMode === 'release-page'
        ? 'updates.readyHint.linux'
        : 'updates.readyHint.auto';

  const runDiagnostics = useCallback(async (): Promise<DiagnosticsReport | null> => {
    setCheckingDiagnostics(true);
    setDiagnosticsError(null);
    setDiagnosticsNotice(null);
    let appInfo: AppInfo | null = null;
    let runtimeSnapshot: RuntimeSnapshot | null = null;
    let runtimeProbeError: string | null = null;
    let bundled: BundledRuntime[] | null = null;
    let ocr: OcrSettings | null = null;
    try {
      appInfo = (await window.opc?.app.getInfo()) ?? null;
    } catch (error) {
      setDiagnosticsError(error instanceof Error ? error.message : String(error));
    }
    try {
      runtimeSnapshot = (await window.opc?.runtime.probe()) ?? null;
    } catch (error) {
      runtimeProbeError = error instanceof Error ? error.message : String(error);
    }
    try {
      const [nextBundled, nextOcr] = await Promise.all([
        window.opc?.runtime.bundled?.() ?? Promise.resolve(null),
        window.opc?.runtime.ocr?.() ?? Promise.resolve(null),
      ]);
      bundled = nextBundled ?? null;
      ocr = nextOcr ?? null;
    } catch {
      // 诊断项缺失不应阻断其他环境信息收集。
    }
    const report = buildDiagnosticsReport({
      app: appInfo,
      server: {
        hostName: serverHostName,
        httpBaseUrl: serverHttpBaseUrl,
        tier: serverTier,
      },
      runtimeSnapshot,
      runtimeProbeError,
      bundled,
      ocr,
      localBridgeAvailable: Boolean(window.opcRemoteLocal?.ipc),
    });
    setDiagnostics(report);
    setCheckingDiagnostics(false);
    return report;
  }, [serverHostName, serverHttpBaseUrl, serverTier]);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics, connectionEpoch]);

  const downloadDiagnosticsInBrowser = (text: string, fileName: string) => {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportDiagnostics = async () => {
    const report = diagnostics ?? (await runDiagnostics());
    if (!report) return;
    const text = formatDiagnosticsText(report);
    const fileName = diagnosticsFileName(report);
    try {
      const localIpc = window.opcRemoteLocal?.ipc;
      if (localIpc) {
        const result = (await localIpc.invoke('file:saveAs', {
          defaultName: fileName,
          text,
        })) as { ok?: boolean; error?: string } | undefined;
        if (result?.ok) setDiagnosticsNotice(t('settings.about.diagnosticsExported'));
        else if (result?.error && result.error !== '已取消') {
          setDiagnosticsNotice(result.error);
        }
      } else {
        downloadDiagnosticsInBrowser(text, fileName);
        setDiagnosticsNotice(t('settings.about.diagnosticsExported'));
      }
    } catch (error) {
      setDiagnosticsNotice(
        `${t('settings.about.diagnosticsExportFailed')}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  const copyDiagnostics = async () => {
    const report = diagnostics ?? (await runDiagnostics());
    if (!report) return;
    try {
      await navigator.clipboard.writeText(formatDiagnosticsText(report));
      setDiagnosticsNotice(t('settings.about.diagnosticsCopied'));
    } catch (error) {
      setDiagnosticsNotice(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      <PageHeader crumbs={[en ? 'Settings' : '设置']} title={en ? 'About' : '关于'} />
      <Section title="Buddy Remote" description={(en ? 'Client version ' : '客户端版本 ') + version}>
        <div className="space-y-3 p-4 text-sm text-ink-secondary">
          <p className="break-all">{session?.connection.host?.hostName} · {session?.connection.activeEndpoint?.httpBaseUrl}</p>
          <p>{en ? 'The server stores conversations and runs scheduled tasks even when this computer is off.' : '聊天记录保存在服务器上。电脑关机后，服务器仍会运行定时任务。'}</p>
          <Link className={buttonClass.secondary} to="/settings?page=remote">{en ? 'Server connection' : '服务器连接'}</Link>
        </div>
      </Section>
      <Section title={en ? 'Client updates' : '客户端更新'} description={statusText}>
        {!updatesSupported ? (
          <p className="p-4 text-sm text-ink-tertiary">
            {t('settings.notifications.unsupportedNote')}
          </p>
        ) : (
          <div className="space-y-4 p-4 text-sm text-ink-secondary">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium text-ink">{t('updates.autoCheckLabel')}</p>
                <p className="mt-0.5 text-xs-plus text-ink-tertiary">{t('updates.autoCheckHint')}</p>
              </div>
              <Toggle
                checked={snapshot?.autoCheck ?? true}
                label={t('updates.autoCheckLabel')}
                onChange={(autoCheck) => void setAutoCheck(autoCheck)}
              />
            </div>

            <div>
              <p className="text-sm text-ink">{statusText}</p>
              {state === 'downloading' ? (
                <div className="mt-2 space-y-1.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="text-xs text-ink-tertiary">
                    {t('updates.desc.downloading', { percent: progress })}
                  </p>
                </div>
              ) : null}
              {ready ? (
                <p className="mt-2 text-xs text-ink-secondary">{t(readyHintKey)}</p>
              ) : null}
              {errorText ? <p className="mt-2 text-xs text-danger">{errorText}</p> : null}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={state === 'checking' || downloading}
                onClick={() => void check()}
                className={buttonClass.secondary}
              >
                {state === 'checking' ? t('updates.actions.checking') : t('updates.actions.checkNow')}
              </button>
              {availableVersion && !ready ? (
                <button
                  type="button"
                  disabled={downloading}
                  onClick={() => void download()}
                  className={buttonClass.primary}
                >
                  {downloading
                    ? t('updates.actions.downloadingPct', { percent: progress })
                    : snapshot?.installMode === 'release-page'
                      ? t('updates.actions.goRelease')
                      : snapshot?.installMode === 'auto'
                        ? t('updates.actions.updateNow')
                        : t('updates.actions.downloadNow')}
                </button>
              ) : null}
              {ready ? (
                <button
                  type="button"
                  onClick={() => void install()}
                  className={buttonClass.primary}
                >
                  {snapshot?.installMode === 'manual-dmg'
                    ? t('updates.actions.openDmg')
                    : t('updates.actions.installNow')}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void openReleasePage(availableVersion)}
                className={buttonClass.secondary}
              >
                {en ? 'Release page' : '打开发布页'}
              </button>
            </div>

            {platform === 'darwin' ? (
              <p className="text-xs text-ink-tertiary">{t('updates.macUnsignedNote')}</p>
            ) : null}
            {platform === 'linux' ? (
              <p className="text-xs text-ink-tertiary">{t('updates.linuxPackageNote')}</p>
            ) : null}
          </div>
        )}
      </Section>
      <Section
        title={t('settings.about.diagnosticsTitle')}
        description={t('settings.about.diagnosticsHint')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checkingDiagnostics}
              onClick={() => void runDiagnostics()}
              className={buttonClass.secondary}
            >
              {checkingDiagnostics
                ? t('settings.about.diagnosticsRunning')
                : t('settings.about.diagnosticsRun')}
            </button>
            <button
              type="button"
              disabled={checkingDiagnostics}
              onClick={() => void exportDiagnostics()}
              className={buttonClass.secondary}
            >
              {t('settings.about.diagnosticsExport')}
            </button>
            <button
              type="button"
              disabled={checkingDiagnostics}
              onClick={() => void copyDiagnostics()}
              className={buttonClass.secondary}
            >
              {t('settings.about.diagnosticsCopy')}
            </button>
          </div>
        }
      >
        <div className="space-y-3 p-4 text-sm text-ink-secondary">
          {diagnostics ? (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {diagnostics.probes.map((probe) => (
                <li key={probe.id} className="flex items-start gap-2.5 px-3 py-2.5">
                  <span
                    aria-hidden
                    className={`mt-1.5 size-2 shrink-0 rounded-full ${
                      probe.status === 'ok'
                        ? 'bg-success'
                        : probe.status === 'failed'
                          ? 'bg-danger'
                          : 'bg-warning'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs-plus font-medium text-ink">{probe.title}</div>
                    <p className="mt-0.5 font-mono text-xs break-all text-ink-tertiary">
                      {probe.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-tertiary">
              {checkingDiagnostics
                ? t('settings.about.diagnosticsRunning')
                : t('settings.about.diagnosticsHint')}
            </p>
          )}
          {diagnosticsError ? <p className="text-xs text-danger">{diagnosticsError}</p> : null}
          {diagnosticsNotice ? (
            <p className="text-xs text-ink-tertiary">{diagnosticsNotice}</p>
          ) : null}
        </div>
      </Section>
    </>
  );
}
