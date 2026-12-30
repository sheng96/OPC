import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  Globe2,
  Monitor,
  MoreHorizontal,
  PlugZap,
  Power,
  RotateCcw,
  Shield,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type {
  LocalCapabilitiesConfig,
  LocalCapabilityBrowserApprovalCategory,
  LocalCapabilityBrowserMode,
  LocalCapabilityBrowserStatus,
  LocalCapabilityView,
} from '@opc/shared/localCapabilities';
import { cn } from '@/shared/lib/cn';
import { buttonClass, Note, PageHeader, Row, Section, SelectField, StatusBadge, Toggle } from '../kit';

const REMOTE_DEBUGGING_URL = 'chrome://inspect/#remote-debugging';
const CDP_LAUNCH_FLAG = '--remote-debugging-port=9222';
const APPROVAL_OPTIONS: readonly [LocalCapabilityBrowserApprovalCategory, string][] = [
  ['external-submit', 'settings.browser.approval.externalSubmit'],
  ['download', 'settings.browser.approval.download'],
  ['upload', 'settings.browser.approval.upload'],
  ['authentication', 'settings.browser.approval.authentication'],
  ['destructive', 'settings.browser.approval.destructive'],
  ['navigation', 'settings.browser.approval.navigation'],
];
const MODE_TABS = [
  { key: 'managed', icon: Globe2, recommended: true },
  { key: 'attach', icon: PlugZap, recommended: false },
  { key: 'headless', icon: EyeOff, recommended: false },
  { key: 'builtin', icon: Monitor, recommended: false },
] as const satisfies readonly {
  key: LocalCapabilityBrowserMode;
  icon: typeof Globe2;
  recommended: boolean;
}[];

function parseDomainLines(raw: string): string[] {
  return raw
    .split(/\r?\n|,/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function legacyCopyText(text: string): boolean {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function CopyableSnippet({
  value,
  copyLabel,
  copiedLabel,
  copyFailedLabel,
}: {
  value: string;
  copyLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = async () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = legacyCopyText(value);
    setCopyState(ok ? 'copied' : 'failed');
    timerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      timerRef.current = null;
    }, 2000);
  };

  const buttonText =
    copyState === 'copied' ? copiedLabel : copyState === 'failed' ? copyFailedLabel : copyLabel;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
      <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink select-all">{value}</code>
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="inline-flex min-h-[26px] min-w-[26px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-line bg-surface-muted px-2 py-1 text-2xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {copyState === 'copied' ? (
          <Check className="size-3 shrink-0 text-success" aria-hidden="true" />
        ) : (
          <Copy className="size-3 shrink-0 text-ink-tertiary" aria-hidden="true" />
        )}
        <span>{buttonText}</span>
      </button>
    </div>
  );
}

export function LocalCapabilitiesPage() {
  const { t } = useTranslation();
  const bridge = window.opcRemoteLocal?.capabilities;
  const modeTabPrefix = useId();
  const customExecId = useId();
  const allowedDomainsId = useId();
  const blockedDomainsId = useId();
  const modeTabRefs = useRef<Partial<Record<LocalCapabilityBrowserMode, HTMLButtonElement | null>>>({});
  const configRef = useRef<LocalCapabilitiesConfig | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const savedTimerRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [views, setViews] = useState<LocalCapabilityView[]>([]);
  const [config, setConfig] = useState<LocalCapabilitiesConfig | null>(null);
  const [status, setStatus] = useState<LocalCapabilityBrowserStatus | null>(null);
  const [draftEndpoint, setDraftEndpoint] = useState('http://127.0.0.1:9222');
  const [customExecutable, setCustomExecutable] = useState('');
  const [allowedText, setAllowedText] = useState('');
  const [blockedText, setBlockedText] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [openingWindow, setOpeningWindow] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionResult, setConnectionResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedIndicator, setSavedIndicator] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const browser = views.find((item) => item.id === 'browser');

  const showSavedIndicator = useCallback(() => {
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    setSavedIndicator(true);
    savedTimerRef.current = window.setTimeout(() => {
      setSavedIndicator(false);
      savedTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(
    () => () => {
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    },
    [],
  );

  const applyConfig = useCallback((next: LocalCapabilitiesConfig) => {
    configRef.current = next;
    setConfig(next);
    setDraftEndpoint(next.browser.cdpEndpoint);
    setCustomExecutable(next.browser.executablePath);
    setAllowedText(next.browser.allowedDomains.join('\n'));
    setBlockedText(next.browser.blockedDomains.join('\n'));
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!bridge?.getStatus) return;
    try {
      setStatus(await bridge.getStatus());
    } catch {
      // 状态刷新失败不阻断设置页使用。
    }
  }, [bridge]);

  const load = useCallback(async () => {
    if (!bridge) {
      setLoading(false);
      return;
    }
    try {
      const [nextViews, nextConfig, nextStatus] = await Promise.all([
        bridge.list(),
        bridge.getConfig(),
        bridge.getStatus().catch(() => null),
      ]);
      setViews(nextViews);
      applyConfig(nextConfig);
      if (nextStatus) setStatus(nextStatus);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [bridge, applyConfig]);

  useEffect(() => {
    void load();
    if (!bridge?.onChanged) return undefined;
    return bridge.onChanged((next) => {
      setViews(next);
      void refreshStatus();
    });
  }, [bridge, load, refreshStatus]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const toggle = async (capabilityId: string, enabled: boolean) => {
    if (!bridge) return;
    setSavingId(capabilityId);
    setError(null);
    setNotice(null);
    try {
      setViews(await bridge.setEnabled(capabilityId, enabled));
      await refreshStatus();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSavingId(null);
    }
  };

  const saveConfig = async (patch: Partial<LocalCapabilitiesConfig['browser']>) => {
    if (!bridge?.setConfig || !configRef.current) return;
    const optimistic: LocalCapabilitiesConfig = {
      browser: { ...configRef.current.browser, ...patch },
    };
    configRef.current = optimistic;
    setConfig(optimistic);
    setSavingConfig(true);
    setError(null);
    setConnectionResult(null);
    const run = saveQueueRef.current.then(async () => {
      const current = configRef.current;
      if (!current) return;
      const saved = await bridge.setConfig(current);
      if (JSON.stringify(saved) === JSON.stringify(configRef.current)) {
        applyConfig(saved);
      } else {
        configRef.current = saved;
      }
      showSavedIndicator();
    });
    saveQueueRef.current = run.catch(() => undefined);
    try {
      await run;
      await refreshStatus();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      try {
        applyConfig(await bridge.getConfig());
      } catch {
        // 回读失败时保留当前输入供用户修正。
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const openWindow = async () => {
    if (!bridge?.openWindow || openingWindow) return;
    setMenuOpen(false);
    setOpeningWindow(true);
    setError(null);
    setNotice(null);
    try {
      await bridge.openWindow();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setOpeningWindow(false);
    }
  };

  const testConnection = async () => {
    if (!bridge?.testConnection || testingConnection) return;
    setTestingConnection(true);
    setError(null);
    try {
      const trimmed = draftEndpoint.trim();
      if (configRef.current && trimmed && trimmed !== configRef.current.browser.cdpEndpoint) {
        await saveConfig({ cdpEndpoint: trimmed });
      }
      setConnectionResult(await bridge.testConnection());
    } catch (caught) {
      setConnectionResult({
        ok: false,
        message: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setTestingConnection(false);
    }
  };

  const stop = async () => {
    setMenuOpen(false);
    if (!bridge?.stop || !window.confirm(t('settings.browser.confirmStop'))) return;
    setError(null);
    try {
      setStatus(await bridge.stop());
      setNotice(t('settings.browser.stoppedNotice'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const resetProfile = async () => {
    setMenuOpen(false);
    if (!bridge?.resetProfile || !window.confirm(t('settings.browser.confirmReset'))) return;
    setError(null);
    try {
      setStatus(await bridge.resetProfile());
      setNotice(t('settings.browser.resetNotice'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const statusMeta = (() => {
    if (!browser || !browser.available) {
      return {
        tone: 'gray' as const,
        label: t('settings.localCapabilities.statusUnavailable'),
        detail: browser?.reason ?? t('settings.localCapabilities.statusUnavailableDetail'),
      };
    }
    if (status && !status.healthy) {
      return {
        tone: 'red' as const,
        label: t('settings.browser.status.error'),
        detail: status.message ?? t('settings.browser.status.errorDetail'),
      };
    }
    if (browser.enabled) {
      return {
        tone: 'green' as const,
        label: t('settings.localCapabilities.statusEnabled'),
        detail: status?.activeBrowserName
          ? t('settings.localCapabilities.activeBrowser', { name: status.activeBrowserName })
          : t('settings.localCapabilities.statusEnabledDetail'),
      };
    }
    return {
      tone: 'gray' as const,
      label: t('settings.localCapabilities.statusDisabled'),
      detail: t('settings.localCapabilities.statusDisabledDetail'),
    };
  })();

  const mode = config?.browser.mode ?? 'managed';
  const detectedBrowsers = status?.detectedBrowsers ?? [];
  const inputMode = config?.browser.inputMode ?? 'human';
  const attachMethod = config?.browser.attachMethod ?? 'auto-connect';

  const saveDomainField = (field: 'allowedDomains' | 'blockedDomains', raw: string) => {
    if (!configRef.current) return;
    const nextList = parseDomainLines(raw);
    if (!sameStringList(nextList, configRef.current.browser[field])) {
      void saveConfig({ [field]: nextList });
    }
  };

  const handleModeTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % MODE_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + MODE_TABS.length) % MODE_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = MODE_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = MODE_TABS[nextIndex];
    if (!nextTab) return;
    modeTabRefs.current[nextTab.key]?.focus();
    if (nextTab.key !== mode) void saveConfig({ mode: nextTab.key });
  };

  const modeTitleKey = (key: LocalCapabilityBrowserMode) =>
    key === 'builtin'
      ? 'settings.localCapabilities.modes.builtinTitle'
      : `settings.browser.modes.${key}Title`;
  const modeDescKey = (key: LocalCapabilityBrowserMode) =>
    key === 'builtin'
      ? 'settings.localCapabilities.modes.builtinDesc'
      : `settings.browser.modes.${key}Desc`;

  return (
    <>
      <PageHeader
        crumbs={[t('settings.group.computerUse'), t('settings.page.browser')]}
        title={t('settings.browser.title')}
        description={t('settings.browser.description')}
        actions={
          <div className="relative flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute -top-6 right-0 inline-flex items-center gap-1 whitespace-nowrap text-xs text-success transition-opacity duration-150 ${
                savedIndicator ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <Check className="size-3.5 shrink-0" />
              <span>{t('settings.browser.savedNotice')}</span>
            </span>
            <span role="status" className="sr-only">
              {savedIndicator ? t('settings.browser.savedNotice') : ''}
            </span>
            <button
              type="button"
              className={buttonClass.primary}
              disabled={
                !browser?.enabled ||
                (mode !== 'managed' && mode !== 'builtin') ||
                openingWindow ||
                !bridge?.openWindow
              }
              onClick={() => void openWindow()}
            >
              <ExternalLink className="size-3.5" />
              {openingWindow ? t('settings.browser.openingWindow') : t('settings.browser.openWindow')}
            </button>
            {browser?.available && (bridge?.stop || bridge?.resetProfile) ? (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  aria-label={t('settings.browser.moreActions')}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  disabled={savingId === browser.id}
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className={buttonClass.icon}
                >
                  <MoreHorizontal className="size-4 shrink-0" />
                </button>
                {menuOpen ? (
                  <div
                    role="menu"
                    className="absolute top-full right-0 z-20 mt-1.5 w-48 rounded-xl border border-line bg-surface p-1 shadow-[0_8px_24px_-4px_rgba(0,0,0,0.12)]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={savingId === browser.id}
                      onClick={() => void stop()}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:opacity-50"
                    >
                      <Power className="size-3.5 text-ink-tertiary" />
                      <span>{t('settings.browser.stop')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={savingId === browser.id}
                      onClick={() => void resetProfile()}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-surface-muted disabled:opacity-50"
                    >
                      <RotateCcw className="size-3.5 text-ink-tertiary" />
                      <span>{t('settings.browser.resetProfile')}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        }
      />
      <div className="mb-4"><Note tone="info">{t('settings.localCapabilities.deviceBindingHint')}</Note></div>

      {error ? (
        <div className="mb-4 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4 rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm text-ink-secondary">
          {notice}
        </div>
      ) : null}

      {!bridge ? (
        <Section title={t('settings.localCapabilities.title')}>
          <div className="p-4 text-xs text-ink-tertiary">
            {t('settings.localCapabilities.unsupported')}
          </div>
        </Section>
      ) : loading || !browser || !config ? (
        <Section title={t('settings.localCapabilities.title')}>
          <div className="p-4 text-xs text-ink-tertiary">
            {loading ? t('settings.localCapabilities.loading') : t('settings.localCapabilities.unsupported')}
          </div>
        </Section>
      ) : (
        <div className="space-y-5">
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
            <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex min-w-0 items-start gap-4">
                <div className="relative grid size-12 shrink-0 place-items-center rounded-2xl border border-accent/25 bg-accent-soft text-accent-ink">
                  <Globe2 className="size-6" strokeWidth={1.75} aria-hidden="true" />
                  <span
                    className={cn(
                      'absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-surface',
                      statusMeta.tone === 'green'
                        ? 'bg-success'
                        : statusMeta.tone === 'red'
                          ? 'bg-danger'
                          : 'bg-ink-quaternary',
                    )}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-base font-semibold text-ink">
                      {t('settings.browser.heroTitle')}
                    </h3>
                    <StatusBadge tone={statusMeta.tone} label={statusMeta.label} />
                  </div>
                  <p className="mt-1 text-sm text-ink-secondary">
                    {t('settings.browser.enableHint')}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-tertiary">{statusMeta.detail}</p>
                  {status?.message ? (
                    <p className="mt-0.5 text-xs text-warning">{status.message}</p>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3 self-end sm:self-center">
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-medium text-ink-secondary">
                    {browser.enabled ? t('settings.browser.switchOn') : t('settings.browser.switchOff')}
                  </span>
                  <Toggle
                    checked={browser.enabled}
                    disabled={!browser.available || savingId === browser.id}
                    label={browser.title}
                    onChange={(enabled) => void toggle(browser.id, enabled)}
                  />
                </div>
              </div>
            </div>
          </section>

          <Section
            title={t('settings.browser.modeSectionTitle')}
            description={t('settings.browser.modeSectionDesc')}
          >
            <div
              role="tablist"
              aria-label={t('settings.browser.modeSectionTitle')}
              className="flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-line bg-surface-muted/30 px-3"
            >
              {MODE_TABS.map(({ key: modeKey, icon: Icon, recommended }, index) => {
                const selected = mode === modeKey;
                return (
                  <button
                    key={modeKey}
                    ref={(el) => {
                      modeTabRefs.current[modeKey] = el;
                    }}
                    id={`${modeTabPrefix}-tab-${modeKey}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-disabled={savingConfig || undefined}
                    tabIndex={selected ? 0 : -1}
                    onKeyDown={(event) => handleModeTabKeyDown(event, index)}
                    onClick={() => {
                      if (savingConfig || selected) return;
                      void saveConfig({ mode: modeKey });
                    }}
                    className="relative inline-flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm font-medium text-ink-secondary transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-selected:text-accent after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0 after:border-b-2 after:border-transparent aria-selected:after:border-accent"
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t(modeTitleKey(modeKey))}</span>
                    {recommended ? (
                      <span className="rounded-full bg-accent/10 px-1.5 py-px text-2xs font-medium text-accent-ink">
                        {t('settings.browser.recommendedBadge')}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div
              role="tabpanel"
              aria-labelledby={`${modeTabPrefix}-tab-${mode}`}
              className="focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            >
              <div className="bg-surface-muted/20 px-4 py-3 text-xs-plus leading-relaxed text-ink-secondary">
                {t(modeDescKey(mode))}
              </div>

              {mode === 'managed' ? (
                <>
                  <Row
                    label={t('settings.browser.preferredBrowser')}
                    hint={
                      detectedBrowsers.length === 0
                        ? t('settings.browser.noDetectedBrowser')
                        : detectedBrowsers.map((item) => item.name).join(' / ')
                    }
                  >
                    <SelectField
                      ariaLabel={t('settings.browser.preferredBrowser')}
                      value={config.browser.executablePath}
                      disabled={savingConfig}
                      onChange={(value) => void saveConfig({ executablePath: value })}
                      className="w-[16rem] max-w-full"
                    >
                      <option value="">{t('settings.browser.autoDetected')}</option>
                      {detectedBrowsers.map((item) => (
                        <option key={item.executablePath} value={item.executablePath}>
                          {item.name}
                        </option>
                      ))}
                    </SelectField>
                  </Row>
                  <div className="border-t border-line px-4 py-3">
                    <label htmlFor={customExecId} className="block text-sm font-medium text-ink">
                      {t('settings.browser.customExecutable')}
                    </label>
                    <input
                      id={customExecId}
                      type="text"
                      value={customExecutable}
                      disabled={savingConfig}
                      onChange={(event) => setCustomExecutable(event.target.value)}
                      onBlur={() => {
                        const trimmed = customExecutable.trim();
                        if (trimmed !== (configRef.current?.browser.executablePath ?? '')) {
                          void saveConfig({ executablePath: trimmed });
                        }
                      }}
                      placeholder={t('settings.browser.customExecutablePlaceholder')}
                      className="mt-1.5 w-full rounded-lg border border-line bg-surface-muted px-3 py-2 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <Row label={t('settings.browser.headedToggle')} hint={t('settings.browser.headedHint')}>
                    <Toggle
                      checked={config.browser.headed}
                      disabled={savingConfig}
                      label={t('settings.browser.headedToggle')}
                      onChange={(headed) => void saveConfig({ headed })}
                    />
                  </Row>
                </>
              ) : null}

              {mode === 'attach' ? (
                <>
                  <Row label={t('settings.browser.attachMethodLabel')}>
                    <SelectField
                      ariaLabel={t('settings.browser.attachMethodLabel')}
                      value={attachMethod}
                      disabled={savingConfig}
                      onChange={(value) =>
                        void saveConfig({ attachMethod: value === 'cdp' ? 'cdp' : 'auto-connect' })
                      }
                      className="w-[18.5rem] max-w-full"
                    >
                      <option value="auto-connect">{t('settings.browser.attachAutoConnect')}</option>
                      <option value="cdp">{t('settings.browser.attachCdp')}</option>
                    </SelectField>
                  </Row>
                  {attachMethod === 'cdp' ? (
                    <Row label={t('settings.browser.cdpEndpointLabel')}>
                      <input
                        type="text"
                        value={draftEndpoint}
                        disabled={savingConfig}
                        onChange={(event) => {
                          setDraftEndpoint(event.target.value);
                          setConnectionResult(null);
                        }}
                        onBlur={() => {
                          const trimmed = draftEndpoint.trim();
                          if (trimmed && trimmed !== configRef.current?.browser.cdpEndpoint) {
                            void saveConfig({ cdpEndpoint: trimmed });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            const trimmed = draftEndpoint.trim();
                            if (trimmed && trimmed !== configRef.current?.browser.cdpEndpoint) {
                              void saveConfig({ cdpEndpoint: trimmed });
                            }
                          }
                        }}
                        className="w-40 rounded-lg border border-line bg-surface-muted px-3 py-1.5 font-mono text-sm text-ink outline-none focus:border-accent"
                      />
                    </Row>
                  ) : null}
                  <Row label={t('settings.browser.pinTabLabel')} hint={t('settings.browser.pinTabHint')}>
                    <Toggle
                      checked={config.browser.pinTab}
                      disabled={savingConfig}
                      label={t('settings.browser.pinTabLabel')}
                      onChange={(pinTab) => void saveConfig({ pinTab })}
                    />
                  </Row>
                  <div className="border-t border-line bg-surface-muted/35 px-4 py-3 text-xs leading-relaxed text-ink-secondary">
                    <div className="font-medium text-ink">{t('settings.browser.attachGuideTitle')}</div>
                    <p className="mt-1">
                      {attachMethod === 'auto-connect'
                        ? t('settings.browser.attachGuideAuto')
                        : t('settings.browser.attachGuideCdp')}
                    </p>
                    <CopyableSnippet
                      key={attachMethod}
                      value={attachMethod === 'auto-connect' ? REMOTE_DEBUGGING_URL : CDP_LAUNCH_FLAG}
                      copyLabel={t('settings.browser.copyAction')}
                      copiedLabel={t('settings.browser.copiedNotice')}
                      copyFailedLabel={t('settings.browser.copyFailedNotice')}
                    />
                    {attachMethod === 'cdp' ? (
                      <p className="mt-2 text-ink-tertiary">
                        {t('settings.localCapabilities.cdpProfileNote')}
                      </p>
                    ) : null}
                    <p className="mt-2 text-ink-tertiary">{t('settings.browser.attachSecurityNote')}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
                    <div className="min-w-0 flex-1 text-xs">
                      {connectionResult ? (
                        <span className={connectionResult.ok ? 'text-success' : 'text-danger'}>
                          {connectionResult.message}
                        </span>
                      ) : (
                        <span className="text-ink-tertiary">{statusMeta.detail}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      className={buttonClass.secondary}
                      disabled={testingConnection || savingConfig || !bridge.testConnection}
                      onClick={() => void testConnection()}
                    >
                      <PlugZap className="size-3.5" />
                      {testingConnection
                        ? t('settings.browser.testingConnection')
                        : t('settings.browser.testConnection')}
                    </button>
                  </div>
                </>
              ) : null}

              {mode === 'headless' ? (
                <Row
                  label={t('settings.localCapabilities.serverFallbackLabel')}
                  hint={t('settings.localCapabilities.serverFallbackHint')}
                >
                  <span className="text-xs-plus font-medium text-ink-secondary">
                    {t('settings.localCapabilities.serverFallbackValue')}
                  </span>
                </Row>
              ) : null}

              {mode === 'builtin' ? (
                <>
                  <Row
                    label={t('settings.localCapabilities.builtinProfileLabel')}
                    hint={t('settings.localCapabilities.builtinProfileHint')}
                  >
                    <span className="text-xs-plus font-medium text-ink-secondary">
                      {t('settings.localCapabilities.builtinProfileValue')}
                    </span>
                  </Row>
                  <Row
                    label={t('settings.localCapabilities.serverFallbackLabel')}
                    hint={t('settings.localCapabilities.serverFallbackHint')}
                  >
                    <span className="text-xs-plus font-medium text-ink-secondary">
                      {t('settings.localCapabilities.serverFallbackValue')}
                    </span>
                  </Row>
                </>
              ) : null}

              {mode !== 'headless' ? (
                <Row label={t('settings.browser.inputModeLabel')}>
                  <SelectField
                    ariaLabel={t('settings.browser.inputModeLabel')}
                    value={inputMode}
                    disabled={savingConfig}
                    onChange={(value) =>
                      void saveConfig({
                        inputMode: value === 'smooth' || value === 'instant' ? value : 'human',
                      })
                    }
                    className="w-[17rem] max-w-full"
                  >
                    <option value="human">{t('settings.browser.inputModes.human')}</option>
                    <option value="smooth">{t('settings.browser.inputModes.smooth')}</option>
                    <option value="instant">{t('settings.browser.inputModes.instant')}</option>
                  </SelectField>
                </Row>
              ) : null}

              {mode !== 'attach' ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
                  <div className="min-w-0 flex-1 text-xs">
                    {connectionResult ? (
                      <span className={connectionResult.ok ? 'text-success' : 'text-danger'}>
                        {connectionResult.message}
                      </span>
                    ) : (
                      <span className="text-ink-tertiary">{statusMeta.detail}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className={buttonClass.secondary}
                    disabled={testingConnection || savingConfig || !bridge.testConnection}
                    onClick={() => void testConnection()}
                  >
                    <PlugZap className="size-3.5" />
                    {testingConnection
                      ? t('settings.browser.testingConnection')
                      : t('settings.browser.testConnection')}
                  </button>
                </div>
              ) : null}
            </div>
          </Section>

          <Section title={t('settings.browser.domainTitle')} description={t('settings.browser.domainDesc')}>
            <Row label={t('settings.browser.allowAll')} hint={t('settings.browser.allowAllHint')}>
              <Toggle
                checked={config.browser.allowAllDomains}
                disabled={savingConfig}
                label={t('settings.browser.allowAll')}
                onChange={(allowAllDomains) => void saveConfig({ allowAllDomains })}
              />
            </Row>
            <div className="border-t border-line px-4 py-3">
              <label htmlFor={allowedDomainsId} className="block text-sm font-medium text-ink">
                {t('settings.browser.allowedDomains')}
              </label>
              <textarea
                id={allowedDomainsId}
                value={allowedText}
                disabled={savingConfig}
                onChange={(event) => setAllowedText(event.target.value)}
                onBlur={() => saveDomainField('allowedDomains', allowedText)}
                className="mt-2 min-h-24 w-full resize-y rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                placeholder={t('settings.browser.allowedPlaceholder')}
              />
            </div>
            <div className="border-t border-line px-4 py-3">
              <label htmlFor={blockedDomainsId} className="block text-sm font-medium text-ink">
                {t('settings.browser.blockedDomains')}
              </label>
              <textarea
                id={blockedDomainsId}
                value={blockedText}
                disabled={savingConfig}
                onChange={(event) => setBlockedText(event.target.value)}
                onBlur={() => saveDomainField('blockedDomains', blockedText)}
                className="mt-2 min-h-20 w-full resize-y rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                placeholder={t('settings.browser.blockedPlaceholder')}
              />
            </div>
          </Section>

          <Section title={t('settings.browser.approvalTitle')} description={t('settings.browser.approvalDesc')}>
            {APPROVAL_OPTIONS.map(([key, labelKey]) => (
              <Row
                key={key}
                label={t(labelKey)}
                hint={
                  key === 'navigation'
                    ? t('settings.browser.approvalHintNavigation')
                    : t('settings.browser.approvalHint')
                }
              >
                <Toggle
                  checked={config.browser.requireApprovalFor.includes(key)}
                  disabled={savingConfig}
                  label={t(labelKey)}
                  onChange={(enabled) => {
                    const current = configRef.current?.browser.requireApprovalFor ?? [];
                    const next = enabled ? [...new Set([...current, key])] : current.filter((item) => item !== key);
                    void saveConfig({ requireApprovalFor: next });
                  }}
                />
              </Row>
            ))}
          </Section>

          <Section
            title={t('settings.localCapabilities.actionsTitle')}
            description={t('settings.localCapabilities.actionsDesc')}
          >
            <div className="grid gap-px bg-line sm:grid-cols-2">
              {browser.actions.map((action) => (
                <div key={action.id} className="flex items-start gap-2.5 bg-surface px-4 py-3 text-xs">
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
                    <p className="mt-0.5 leading-relaxed text-ink-tertiary">{action.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <div className="flex items-center gap-2 text-xs-plus text-ink-tertiary">
            <Shield className="size-3.5 shrink-0" />
            <span>{t('settings.localCapabilities.securityNote')}</span>
          </div>
          <div className="pt-0.5">
            <Link className={buttonClass.secondary} to="/settings?page=about">
              {t('settings.localCapabilities.openDiagnostics')}
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
