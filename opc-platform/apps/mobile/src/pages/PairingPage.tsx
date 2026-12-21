import { useState } from 'react';
import { ChevronLeft, Globe, Loader2 } from 'lucide-react';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { hapticTap, isAndroidNative } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';

function defaultAndroidName(isEn: boolean): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const match = ua.match(/Android [^;]+;\s*([^)]+)\)/i);
  const model = match?.[1]?.replace(/\s+Build\/.*$/i, '').trim();
  return model ? model + ' (Android)' : isEn ? 'My phone' : '我的手机';
}

export function PairingPage({
  onPaired,
  onCancel,
}: {
  onPaired: () => void;
  onCancel?: () => void;
}) {
  const { bridge } = useRemote();
  const { isEn, t } = useMobileI18n();
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [deviceName, setDeviceName] = useState(() => defaultAndroidName(isEn));
  const [manualEndpoint, setManualEndpoint] = useState(() => typeof location !== 'undefined' && location.pathname.startsWith('/mobile') ? location.origin : '');
  const [manualCode, setManualCode] = useState('');

  async function handleManualPair(event: React.FormEvent) {
    event.preventDefault();
    if (pairing) return;
    setError(null);
    if (!/^\d{6}$/.test(manualCode)) {
      setError(t('请输入服务器生成的 6 位配对码。', 'Enter the 6-digit code from the server.'));
      return;
    }
    setPairing(true);
    try {
      await bridge.pairWithHost({
        manualEndpointUrl: manualEndpoint,
        manualCode,
        deviceName,
        platform: isAndroidNative() ? 'android' : 'web',
      });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairing(false);
    }
  };

  return (
    <div className="m-scroll mobile-safe-top mobile-safe-bottom flex h-full min-h-0 flex-col justify-between overflow-y-auto bg-[var(--m-settings-bg)] px-5 py-6">
      <div className="mx-auto w-full max-w-md space-y-6">
        {onCancel ? (
          <div className="flex items-center justify-start">
            <button
              type="button"
              aria-label={t('返回重连页面', 'Back to reconnecting')}
              onClick={() => {
                void hapticTap('light');
                onCancel();
              }}
              className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
            >
              <ChevronLeft size={22} strokeWidth={2} />
            </button>
          </div>
        ) : null}

        <div className={`space-y-2 text-center ${onCancel ? 'pt-0' : 'pt-3'}`}>
          <div className="flex justify-center">
            <MobileBuddyMark
              size="lg"
              phase={pairing ? 'thinking' : 'idle'}
              animated
              interactive
            />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--m-ink)]">
            {t('连接 Buddy 服务器', 'Connect to Buddy Server')}
          </h1>
          <p className="text-sm leading-relaxed text-[var(--m-ink-secondary)]">
            {t('输入 VPS 或 NAS 的 Tailscale 或局域网地址，以及服务器生成的一次性配对码。', 'Enter your server’s Tailscale or LAN address and one-time pairing code.')}
          </p>
        </div>

        {error ? (
          <div className="rounded-[20px] bg-red-500/10 px-4 py-3 text-xs leading-relaxed text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        {pairing ? (
          <div className="m-muse-card flex flex-col items-center gap-3 p-6 text-center">
            <Loader2 size={28} className="animate-spin text-[var(--m-action-link)]" />
            <p className="text-sm font-medium text-[var(--m-ink)]">
              {t('等待服务器批准配对…', 'Waiting for server approval…')}
            </p>
            <p className="text-xs text-[var(--m-ink-tertiary)]">
              {t('请在服务器上核对并批准这台手机。', 'Review and approve this phone on the server.')}
            </p>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleManualPair(e)}
            className="m-muse-card space-y-4 p-5"
          >
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                {t('本机显示名称', 'Device Name')}
              </span>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="mobile-touch-target w-full rounded-2xl bg-[var(--m-surface-muted)] px-3.5 text-sm text-[var(--m-ink)] outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="flex items-center gap-1 text-xs font-medium text-[var(--m-ink-secondary)]">
                <Globe size={13} />
                {t('服务器地址（局域网 / Tailscale）', 'Server URL (LAN / Tailscale)')}
              </span>
              <input
                type="url"
                placeholder={t(
                  'http://192.168.1.20:18790 或 https://pc.tail1234.ts.net',
                  'http://192.168.1.20:18790 or https://pc.tail1234.ts.net',
                )}
                value={manualEndpoint}
                onChange={(e) => setManualEndpoint(e.target.value)}
                className="mobile-touch-target w-full rounded-2xl bg-[var(--m-surface-muted)] px-3.5 font-mono text-sm text-[var(--m-ink)] outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                {t('6 位配对码', '6-Digit Code')}
              </span>
              <div className="relative">
                <div aria-hidden="true" className="grid grid-cols-6 gap-2">
                  {[0, 1, 2, 3, 4, 5].map((idx) => {
                    const digit = manualCode[idx] ?? '';
                    const isFocusedSlot = idx === Math.min(manualCode.length, 5);
                    return (
                      <div
                        key={idx}
                        className={`flex h-11 items-center justify-center rounded-xl border font-mono text-base font-semibold transition ${
                          digit
                            ? 'border-[var(--m-border-strong)] bg-[var(--m-bg)] text-[var(--m-ink)]'
                            : isFocusedSlot
                              ? 'border-[var(--m-accent)] bg-[var(--m-bg)] text-[var(--m-ink-quaternary)]'
                              : 'border-[var(--m-border)] bg-[var(--m-surface-muted)] text-[var(--m-ink-quaternary)]'
                        }`}
                      >
                        {digit || '·'}
                      </div>
                    );
                  })}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  aria-label={t('6 位配对码', '6-digit pairing code')}
                  placeholder={t('输入 6 位配对码', 'Enter 6-digit code')}
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="absolute inset-0 size-full cursor-text opacity-0"
                />
              </div>
            </label>

            <button
              type="submit"
              className="buddy-send-button mobile-touch-target w-full rounded-full py-3 text-sm font-semibold"
            >
              {t('发起安全配对', 'Pair Securely')}
            </button>
          </form>
        )}
      </div>

      <p className="pt-4 text-center text-xs text-[var(--m-ink-tertiary)]">
        {t('Buddy Mobile · 仅连接你信任的服务器', 'Buddy Mobile · Connect only to trusted servers')}
      </p>
    </div>
  );
}
