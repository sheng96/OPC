import { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAppUpdates } from '@/features/updates/model/useAppUpdates';
import { ServerContext } from '@/remote/ServerConnection';
import { buttonClass, PageHeader, Section, Toggle } from '../kit';

export function AboutPage() {
  const { t, i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const session = useContext(ServerContext);
  const [version, setVersion] = useState('…');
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
    </>
  );
}
