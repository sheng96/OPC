import { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  RemoteDeviceTierView,
  RemotePairingCodeView,
  RemoteServerDevicesView,
} from '@opc/shared/domain';
import { ServerContext } from '@/remote/ServerConnection';
import { buttonClass, KeyTag, Note, Row, Section, StatusBadge } from '../kit';

export interface DevicesPanelProps {
  view: RemoteServerDevicesView | null;
  code: RemotePairingCodeView | null;
  now: number;
  busy: string | null;
  error: string | null;
  notice: string | null;
  revokeConfirmId: string | null;
  onGenerate: () => void;
  onApprove: (requestId: string, tier: RemoteDeviceTierView) => void;
  onReject: (requestId: string) => void;
  onRevoke: (deviceId: string) => void;
  onSetTier: (deviceId: string, tier: RemoteDeviceTierView) => void;
}

/** 设备授权面板：展示配对码、待批准请求和已授权设备，所有操作都在桌面端完成。 */
export function DevicesPanel({
  view,
  code,
  now,
  busy,
  error,
  notice,
  revokeConfirmId,
  onGenerate,
  onApprove,
  onReject,
  onRevoke,
  onSetTier,
}: DevicesPanelProps) {
  const { t } = useTranslation();
  const codeActive = code !== null && code.expiresAt > now;
  const remainingSeconds = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1000)) : 0;
  const pending = view?.pendingRequests ?? [];
  const devices = view?.devices ?? [];

  return (
    <div className="mx-auto mt-6 w-full max-w-lg space-y-4">
      {error ? (
        <Note tone="warn">{error}</Note>
      ) : null}
      {notice ? <Note tone="info">{notice}</Note> : null}

      <Section
        title={t('settings.devices.title')}
        description={t('settings.devices.hint')}
        action={
          <button
            type="button"
            className={buttonClass.primary}
            disabled={busy !== null}
            onClick={onGenerate}
          >
            {busy === 'generate' ? t('settings.devices.generating') : t('settings.devices.generate')}
          </button>
        }
      >
        {codeActive && code ? (
          <Row label={t('settings.devices.codeLabel')} hint={t('settings.devices.codeHint')}>
            <span className="font-mono text-lg tracking-[0.3em] text-ink">{code.manualCode}</span>
            <KeyTag>{t('settings.devices.expiresIn', { seconds: remainingSeconds })}</KeyTag>
          </Row>
        ) : (
          <Row
            label={t('settings.devices.codeLabel')}
            hint={code ? t('settings.devices.expired') : t('settings.devices.codeHint')}
          />
        )}
      </Section>

      <Section title={t('settings.devices.pendingTitle')}>
        {pending.length === 0 ? (
          <Row label={<span className="text-ink-tertiary">{t('settings.devices.pendingEmpty')}</span>} />
        ) : (
          pending.map((request) => {
            const desktopFirst = request.platform === 'desktop';
            const platformLabel = t(
              request.platform === 'desktop'
                ? 'settings.devices.platformDesktop'
                : request.platform === 'android'
                  ? 'settings.devices.platformAndroid'
                  : 'settings.devices.platformWeb',
            );
            return (
              <Row
                key={request.requestId}
                label={request.deviceName}
                hint={`${platformLabel} · ${t('settings.devices.fromIp', { ip: request.remoteIp })} · ${t(
                  'settings.devices.expiresIn',
                  { seconds: Math.max(0, Math.ceil((request.expiresAt - now) / 1000)) },
                )}`}
              >
                <button
                  type="button"
                  className={desktopFirst ? buttonClass.primary : buttonClass.secondary}
                  disabled={busy !== null}
                  onClick={() => onApprove(request.requestId, 'desktop')}
                >
                  {t('settings.devices.approveDesktop')}
                </button>
                <button
                  type="button"
                  className={desktopFirst ? buttonClass.secondary : buttonClass.primary}
                  disabled={busy !== null}
                  onClick={() => onApprove(request.requestId, 'standard')}
                >
                  {t('settings.devices.approveStandard')}
                </button>
                <button
                  type="button"
                  className={buttonClass.danger}
                  disabled={busy !== null}
                  onClick={() => onReject(request.requestId)}
                >
                  {t('settings.devices.reject')}
                </button>
              </Row>
            );
          })
        )}
      </Section>

      <Section title={t('settings.devices.pairedTitle')}>
        {devices.length === 0 ? (
          <Row label={<span className="text-ink-tertiary">{t('settings.devices.pairedEmpty')}</span>} />
        ) : (
          devices.map((device) => (
            <Row
              key={device.id}
              label={
                <>
                  <span className="min-w-0 truncate">{device.name}</span>
                  <StatusBadge
                    tone={device.online ? 'green' : 'gray'}
                    label={device.online ? t('settings.devices.online') : t('settings.devices.offline')}
                  />
                  <KeyTag>
                    {device.tier === 'desktop'
                      ? t('settings.devices.tierDesktop')
                      : t('settings.devices.tierStandard')}
                  </KeyTag>
                </>
              }
              hint={device.lastIp ? t('settings.devices.fromIp', { ip: device.lastIp }) : undefined}
            >
              <button
                type="button"
                className={buttonClass.secondary}
                disabled={busy !== null}
                onClick={() =>
                  onSetTier(device.id, device.tier === 'desktop' ? 'standard' : 'desktop')
                }
              >
                {device.tier === 'desktop'
                  ? t('settings.devices.asStandard')
                  : t('settings.devices.asDesktop')}
              </button>
              <button
                type="button"
                className={buttonClass.danger}
                disabled={busy !== null}
                onClick={() => onRevoke(device.id)}
              >
                {revokeConfirmId === device.id
                  ? t('settings.devices.revokeConfirm')
                  : t('settings.devices.revoke')}
              </button>
            </Row>
          ))
        )}
      </Section>
    </div>
  );
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 只在已连接的 desktop 权限电脑上挂载，避免普通手机或无连接时展示无意义的设备管理。 */
export function DevicesSection() {
  const session = useContext(ServerContext);
  if (!session || session.connection.phase !== 'connected' || session.connection.tier !== 'desktop') {
    return null;
  }
  return <ConnectedDevices />;
}

/** 读取服务器设备状态并执行授权操作；经由要求 desktop 权限的 server.invoke 通道。 */
function ConnectedDevices() {
  const { t } = useTranslation();
  const [view, setView] = useState<RemoteServerDevicesView | null>(null);
  const [code, setCode] = useState<RemotePairingCodeView | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revokeConfirmId, setRevokeConfirmId] = useState<string | null>(null);

  const requireBridge = useCallback(() => {
    const bridge = window.opc?.devices;
    if (!bridge) throw new Error(t('settings.devices.unavailable'));
    return bridge;
  }, [t]);

  const refresh = useCallback(async () => {
    try {
      setView(await requireBridge().status());
    } catch (err) {
      setError(t('settings.devices.failed', { message: failureText(err) }));
    }
  }, [requireBridge, t]);

  const run = useCallback(
    async (key: string, action: () => Promise<void>) => {
      setBusy(key);
      setError(null);
      setNotice(null);
      try {
        await action();
      } catch (err) {
        setError(t('settings.devices.failed', { message: failureText(err) }));
      } finally {
        setBusy(null);
      }
    },
    [t],
  );

  useEffect(() => {
    void refresh();
    const bridge = window.opc?.devices;
    const off = bridge?.onChanged(() => {
      void refresh();
    });
    const timer = window.setInterval(() => {
      void refresh();
    }, 5000);
    return () => {
      off?.();
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleGenerate = () =>
    void run('generate', async () => {
      setCode(await requireBridge().createPairingSession());
    });

  const handleApprove = (requestId: string, tier: RemoteDeviceTierView) =>
    void run('approve', async () => {
      if (await requireBridge().approvePairing(requestId, tier)) {
        setNotice(t('settings.devices.approved'));
      } else {
        setError(t('settings.devices.requestExpired'));
      }
      await refresh();
    });

  const handleReject = (requestId: string) =>
    void run('reject', async () => {
      if (await requireBridge().rejectPairing(requestId)) {
        setNotice(t('settings.devices.rejected'));
      } else {
        setError(t('settings.devices.requestExpired'));
      }
      await refresh();
    });

  const handleRevoke = (deviceId: string) => {
    if (revokeConfirmId !== deviceId) {
      setRevokeConfirmId(deviceId);
      return;
    }
    setRevokeConfirmId(null);
    void run('revoke', async () => {
      await requireBridge().revoke(deviceId);
      setNotice(t('settings.devices.revoked'));
      await refresh();
    });
  };

  const handleSetTier = (deviceId: string, tier: RemoteDeviceTierView) =>
    void run('tier', async () => {
      await requireBridge().setTier(deviceId, tier);
      await refresh();
    });

  return (
    <DevicesPanel
      view={view}
      code={code}
      now={now}
      busy={busy}
      error={error}
      notice={notice}
      revokeConfirmId={revokeConfirmId}
      onGenerate={handleGenerate}
      onApprove={handleApprove}
      onReject={handleReject}
      onRevoke={handleRevoke}
      onSetTier={handleSetTier}
    />
  );
}
