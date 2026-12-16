import { useState } from 'react';
import type { RemoteEndpoint } from '@opc/remote-protocol';
import { useRemote } from '../app/RemoteContext';
import { useMobileI18n } from '../shared/mobileI18n';

export function ServerAddressForm() {
  const { bridge, connection: { host } } = useRemote();
  const { t } = useMobileI18n();
  const existingCustom = host?.preferredUrl ??
    host?.endpoints?.find((ep): ep is Extract<RemoteEndpoint, { kind: 'custom' }> => ep.kind === 'custom')?.url ?? '';

  const [customUrl, setCustomUrl] = useState(existingCustom);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const handleSaveEndpoints = async () => {
    if (!host || saving) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      await bridge.changeServerAddress(customUrl);
      setSavedNotice(t('地址已保存，正在重新连接。', 'Address saved, reconnecting…'));
    } catch (err) {
      setSavedNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (!host) return null;
  return (
    <form onSubmit={(event) => { event.preventDefault(); void handleSaveEndpoints(); }}>
        <label className="block px-5 py-3.5">
          <div className="text-[12.5px] font-medium text-[var(--m-ink-tertiary)]">
            {t('服务器地址（局域网 / Tailscale）', 'Server URL (LAN / Tailscale)')}
          </div>
          <input
            type="url" required disabled={saving}
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="http://100.88.12.34:18790"
            className="mt-1.5 w-full bg-transparent font-mono text-[13.5px] text-[var(--m-ink)] placeholder:text-[var(--m-ink-quaternary)] outline-none"
          />
        </label>

        <button
          type="submit"
          disabled={saving || !customUrl.trim()}
          className="mobile-touch-target flex min-h-[52px] w-full items-center justify-center px-5 text-[15px] font-semibold text-[var(--m-action-link)] active:bg-[var(--m-surface-hover)]"
        >
          {t('保存并测试重连', 'Save & Test Reconnect')}
        </button>
      {savedNotice ? (
        <div className="px-5 pt-2 text-xs font-medium text-[var(--m-ink-secondary)]">{savedNotice}</div>
      ) : null}
    </form>
  );
}
