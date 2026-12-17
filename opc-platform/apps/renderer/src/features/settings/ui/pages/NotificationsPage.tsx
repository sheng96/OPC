import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  NotificationSettings,
  NotificationSettingsPatch,
  NotificationWhen,
} from '@opc/shared/domain';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import {
  loadDesktopNotificationSettings,
  saveDesktopNotificationSettings,
} from '@/shared/notifications/desktopNotificationSettings';
import { buttonClass, Note, PageHeader, Row, Section, Segmented, Toggle } from '../kit';

const WHEN_OPTIONS: { value: NotificationWhen; labelKey: string }[] = [
  { value: 'background', labelKey: 'settings.notifications.whenBackground' },
  { value: 'always', labelKey: 'settings.notifications.whenAlways' },
];

/** Settings → 通用 → 桌面通知；设置只存当前客户端本地，不写入服务端。 */
export function NotificationsPage() {
  const { t } = useTranslation();
  const profile = useCompanyProfile();
  const [settings, setSettings] = useState<NotificationSettings>(() =>
    loadDesktopNotificationSettings(),
  );
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);

  const local = window.opcRemoteLocal;
  const supported = Boolean(local?.notifications);
  const controlsDisabled = !supported;
  const childDisabled = controlsDisabled || !settings.enabled;

  const applyPatch = (patch: NotificationSettingsPatch) => {
    setFeedback(null);
    setSettings((previous) => saveDesktopNotificationSettings(patch, previous));
  };

  const handleSendTest = async () => {
    const notifications = local?.notifications;
    if (!notifications || testing) return;
    setTesting(true);
    setFeedback(null);
    try {
      const result = await notifications.show({
        title: t('settings.notifications.testTitle', {
          name: assistantName(profile, 'Buddy'),
        }),
        body: t('settings.notifications.testBody'),
        silent: !settings.sound,
      });
      setFeedback(
        result.ok
          ? { tone: 'info', text: t('settings.notifications.testSent') }
          : {
              tone: 'warn',
              text: t('settings.notifications.testFailed', { reason: result.reason ?? 'unknown' }),
            },
      );
    } catch (error) {
      setFeedback({
        tone: 'warn',
        text: t('settings.notifications.testFailed', {
          reason: error instanceof Error ? error.message : String(error),
        }),
      });
    } finally {
      setTesting(false);
    }
  };

  const attentionHint =
    local?.platform === 'darwin'
      ? t('settings.notifications.attentionHintMac')
      : local?.platform === 'win32'
        ? t('settings.notifications.attentionHintWin')
        : t('settings.notifications.attentionHintGeneric');

  return (
    <div className="space-y-5">
      <PageHeader
        crumbs={[t('settings.group.general'), t('settings.page.notifications')]}
        title={t('settings.page.notifications')}
        description={t('settings.notifications.description')}
        actions={
          <button
            type="button"
            disabled={controlsDisabled || testing}
            onClick={() => void handleSendTest()}
            className={buttonClass.secondary}
          >
            <BellRing className="size-3.5" />
            <span>
              {testing
                ? t('settings.notifications.testing')
                : t('settings.notifications.testButton')}
            </span>
          </button>
        }
      />

      {!supported ? <Note tone="warn">{t('settings.notifications.unsupportedNote')}</Note> : null}
      {feedback ? <Note tone={feedback.tone}>{feedback.text}</Note> : null}

      <Section
        title={t('settings.notifications.generalTitle')}
        description={t('settings.notifications.generalDescription')}
      >
        <Row
          label={t('settings.notifications.enableLabel')}
          hint={t('settings.notifications.enableHint')}
          disabled={controlsDisabled}
        >
          <Toggle
            checked={settings.enabled}
            disabled={controlsDisabled}
            label={t('settings.notifications.enableLabel')}
            onChange={(enabled) => applyPatch({ enabled })}
          />
        </Row>

        <Row
          label={t('settings.notifications.whenLabel')}
          hint={t('settings.notifications.whenHint')}
          disabled={childDisabled}
        >
          <Segmented
            value={settings.when}
            label={t('settings.notifications.whenLabel')}
            options={WHEN_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.labelKey),
            }))}
            onChange={(when) => applyPatch({ when })}
          />
        </Row>
      </Section>

      <Section
        title={t('settings.notifications.eventsTitle')}
        description={t('settings.notifications.eventsDescription')}
      >
        <Row
          label={t('settings.notifications.eventNeedsActionLabel')}
          hint={t('settings.notifications.eventNeedsActionHint')}
          disabled={childDisabled}
        >
          <Toggle
            checked={settings.events.needsAction}
            disabled={childDisabled}
            label={t('settings.notifications.eventNeedsActionLabel')}
            onChange={(needsAction) => applyPatch({ events: { needsAction } })}
          />
        </Row>

        <Row
          label={t('settings.notifications.eventRepliesLabel')}
          hint={t('settings.notifications.eventRepliesHint')}
          disabled={childDisabled}
        >
          <Toggle
            checked={settings.events.replies}
            disabled={childDisabled}
            label={t('settings.notifications.eventRepliesLabel')}
            onChange={(replies) => applyPatch({ events: { replies } })}
          />
        </Row>

        <Row
          label={t('settings.notifications.eventErrorsLabel')}
          hint={t('settings.notifications.eventErrorsHint')}
          disabled={childDisabled}
        >
          <Toggle
            checked={settings.events.errors}
            disabled={childDisabled}
            label={t('settings.notifications.eventErrorsLabel')}
            onChange={(errors) => applyPatch({ events: { errors } })}
          />
        </Row>
      </Section>

      <Section
        title={t('settings.notifications.deliveryTitle')}
        description={t('settings.notifications.deliveryDescription')}
      >
        <Row
          label={t('settings.notifications.soundLabel')}
          hint={t('settings.notifications.soundHint')}
          disabled={childDisabled}
        >
          <Toggle
            checked={settings.sound}
            disabled={childDisabled}
            label={t('settings.notifications.soundLabel')}
            onChange={(sound) => applyPatch({ sound })}
          />
        </Row>

        <Row
          label={t('settings.notifications.previewLabel')}
          hint={t('settings.notifications.previewHint')}
          disabled={childDisabled}
        >
          <Toggle
            checked={settings.showPreview}
            disabled={childDisabled}
            label={t('settings.notifications.previewLabel')}
            onChange={(showPreview) => applyPatch({ showPreview })}
          />
        </Row>

        <Row
          label={t('settings.notifications.attentionLabel')}
          hint={attentionHint}
          disabled={childDisabled}
        >
          <Toggle
            checked={settings.attentionCue}
            disabled={childDisabled}
            label={t('settings.notifications.attentionLabel')}
            onChange={(attentionCue) => applyPatch({ attentionCue })}
          />
        </Row>
      </Section>
    </div>
  );
}
