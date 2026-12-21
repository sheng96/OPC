import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { LocalCapabilityView } from '@opc/shared/localCapabilities';
import { buttonClass, PageHeader, Section, Toggle } from '../kit';

export function LocalCapabilitiesPage() {
  const { t, i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const bridge = window.opcRemoteLocal?.capabilities;
  const [views, setViews] = useState<LocalCapabilityView[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!bridge) {
      setLoading(false);
      return;
    }
    try {
      setViews(await bridge.list());
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    void load();
    if (!bridge?.onChanged) return;
    return bridge.onChanged((next) => setViews(next));
  }, [bridge, load]);

  const toggle = async (capabilityId: string, enabled: boolean) => {
    if (!bridge) return;
    setSavingId(capabilityId);
    setError(null);
    try {
      setViews(await bridge.setEnabled(capabilityId, enabled));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <>
      <PageHeader
        crumbs={[en ? 'Settings' : '设置', en ? 'Capabilities' : '能力']}
        title={t('settings.page.localCapabilities')}
      />
      <Section
        title={t('settings.localCapabilities.title')}
        description={t('settings.localCapabilities.hint')}
      >
        <div className="space-y-3 p-4 text-sm text-ink-secondary">
          {!bridge ? (
            <p className="text-xs text-ink-tertiary">{t('settings.localCapabilities.unsupported')}</p>
          ) : loading ? (
            <p className="text-xs text-ink-tertiary">{t('settings.localCapabilities.loading')}</p>
          ) : (
            views.map((capability) => (
              <div key={capability.id} className="rounded-lg border border-line bg-surface-muted/20">
                <div className="flex items-start justify-between gap-4 border-b border-line px-3 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">{capability.title}</div>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-tertiary">
                      {capability.description}
                    </p>
                    {!capability.available && capability.reason ? (
                      <p className="mt-1 text-xs text-warning">{capability.reason}</p>
                    ) : null}
                  </div>
                  <Toggle
                    checked={capability.enabled}
                    disabled={!capability.available || savingId === capability.id}
                    label={capability.title}
                    onChange={(enabled) => void toggle(capability.id, enabled)}
                  />
                </div>
                <ul className="divide-y divide-line/70">
                  {capability.actions.map((action) => (
                    <li key={action.id} className="flex items-start gap-2 px-3 py-2 text-xs">
                      <span
                        aria-hidden
                        className={`mt-1 size-1.5 shrink-0 rounded-full ${
                          action.risk === 'high'
                            ? 'bg-danger'
                            : action.risk === 'medium'
                              ? 'bg-warning'
                              : 'bg-success'
                        }`}
                      />
                      <div className="min-w-0">
                        <span className="font-medium text-ink">{action.title}</span>
                        <span className="ml-2 text-ink-tertiary">{action.description}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
          {error ? <p className="text-xs text-danger">{error}</p> : null}
          <p className="text-xs text-ink-tertiary">{t('settings.localCapabilities.securityNote')}</p>
          <div className="pt-1">
            <Link className={buttonClass.secondary} to="/settings?page=about">
              {t('settings.localCapabilities.openDiagnostics')}
            </Link>
          </div>
        </div>
      </Section>
    </>
  );
}
