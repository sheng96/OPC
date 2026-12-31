import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { AssistantActivity } from '@opc/shared/ipc';
import {
  Brain,
  ChevronRight,
  Fingerprint,
  List,
  Monitor,
  PanelRightOpen,
  Pencil,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { useChatRuntime } from '@/features/chat/model/useChatRuntime';
import { useWorkRuntime } from '@/features/task/model/useWorkRuntime';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { ServerContext } from '@/remote/ServerConnection';
import { cn } from '@/shared/lib/cn';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { emitBuddySignal } from '@/shared/ui/buddyEvents';
import { groupWorkbenchTasks, type TaskWorkbenchGroups } from './taskWorkbenchModel';
import { ActionList, TaskActivity } from './TaskActivity';
import { useWorkbenchAvatar } from './useWorkbenchAvatar';

const tabs = [
  { id: 'activity', icon: List },
  { id: 'security', icon: ShieldCheck },
  { id: 'identity', icon: Fingerprint },
] as const;
const wideScreen = '(min-width: 1120px)';

export function TaskWorkbench({ activity }: { activity?: AssistantActivity }) {
  const { t } = useTranslation();
  const [wide, setWide] = useState(
    () => typeof window === 'undefined' || window.matchMedia(wideScreen).matches,
  );
  const [pinned, setPinned] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>('activity');
  const drawer = useRef<HTMLDialogElement>(null);
  const { tasks, getSubtasks } = useWorkRuntime();
  const { conversations, agents } = useChatRuntime();
  const groups = useMemo(() => groupWorkbenchTasks(tasks, conversations), [tasks, conversations]);
  const count = groups.waiting.length + groups.running.length;
  const approvals = groups.waiting.filter((action) => action.kind === 'approval');
  const visible = wide ? pinned : drawerOpen;
  const dismiss = () => setDrawerOpen(false);

  useEffect(() => {
    const media = window.matchMedia(wideScreen);
    const resize = () => {
      setWide(media.matches);
      setDrawerOpen(false);
    };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const dialog = drawer.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [drawerOpen]);

  if (!visible)
    return (
      <button
        type="button"
        title={t('workbench.open')}
        aria-label={t('workbench.open')}
        onClick={() => (wide ? setPinned(true) : setDrawerOpen(true))}
        className="absolute top-2 right-3 z-20 grid size-8 place-items-center rounded-full bg-surface text-ink-secondary shadow-card hover:bg-surface-hover"
      >
        <PanelRightOpen size={17} />
        {count > 0 && (
          <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-accent px-1 text-3xs text-white">
            {count}
          </span>
        )}
      </button>
    );

  const panel = (
    <aside
      aria-label={t('workbench.activity')}
      className="relative flex h-full w-[min(320px,92vw)] shrink-0 flex-col border-l border-line-strong/80 bg-[var(--panel-bg-base)] text-ink"
    >
      <button
        type="button"
        aria-label={t('workbench.close')}
        title={t('workbench.close')}
        onClick={() => (wide ? setPinned(false) : dismiss())}
        className="absolute top-2 right-2.5 z-10 grid size-8 place-items-center rounded-full hover:bg-surface-hover"
      >
        <X size={17} strokeWidth={1.6} />
      </button>
      <AssistantProfile activity={activity} groups={groups} onLeave={dismiss} />
      <div
        role="tablist"
        aria-label={t('common.appName')}
        className="mx-3.5 grid h-8 shrink-0 grid-cols-3 rounded-full bg-surface-hover/80 p-[3px]"
      >
        {tabs.map(({ id, icon: Icon }, index) => (
          <button
            type="button"
            role="tab"
            key={id}
            id={'buddy-tab-' + id}
            aria-controls="buddy-pane"
            aria-selected={id === tab}
            title={t('workbench.' + id)}
            aria-label={t('workbench.' + id)}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const next =
                (index + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
              setTab(tabs[next]!.id);
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            }}
            className={cn(
              'relative grid place-items-center rounded-full transition-colors',
              tab === id
                ? 'bg-surface shadow-[0_1px_6px_rgba(0,0,0,0.14)]'
                : 'text-ink-secondary hover:text-ink',
              index > 0 &&
                tab !== id &&
                tab !== tabs[index - 1]?.id &&
                'before:absolute before:left-0 before:h-3.5 before:w-px before:bg-line-strong',
            )}
          >
            <Icon size={15} strokeWidth={1.7} />
            {id === 'security' && approvals.length > 0 && (
              <span className="absolute top-1 left-[calc(50%+8px)] size-1.5 rounded-full bg-warning" />
            )}
          </button>
        ))}
      </div>
      <div
        key={tab}
        id="buddy-pane"
        role="tabpanel"
        aria-labelledby={'buddy-tab-' + tab}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pt-3 pb-6"
      >
        {tab === 'activity' ? (
          <TaskActivity
            groups={groups}
            tasks={tasks}
            agents={agents}
            getSubtasks={getSubtasks}
            onLeave={dismiss}
          />
        ) : tab === 'security' ? (
          <>
            {approvals.length ? (
              <ActionList actions={approvals} onLeave={dismiss} />
            ) : (
              <p className="py-4 text-center text-sm text-ink-tertiary">
                {t('workbench.noApprovals')}
              </p>
            )}
            <SettingLink page="runtime" icon={ShieldCheck} />
            <SettingLink page="localCapabilities" icon={Monitor} />
            <SettingLink page="remote" icon={Settings2} />
          </>
        ) : (
          <Preferences />
        )}
      </div>
    </aside>
  );
  if (wide) return panel;
  return (
    <dialog
      ref={drawer}
      aria-label={t('workbench.activity')}
      onCancel={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none bg-transparent p-0 shadow-xl backdrop:bg-black/25"
    >
      {panel}
    </dialog>
  );
}

function AssistantProfile({
  activity,
  groups,
  onLeave,
}: {
  activity?: AssistantActivity;
  groups: TaskWorkbenchGroups;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const name = assistantName(useCompanyProfile());
  const connected = useContext(ServerContext)?.connection.phase === 'connected';
  const visual = useWorkbenchAvatar(activity, groups, connected);
  const status = t(`workbench.avatarActivity.${visual.actionKind}`, {
    defaultValue: t(`chat.activity.${visual.actionKind}`),
  });
  return (
    <header className="flex shrink-0 flex-col items-center px-5 pt-5 pb-9 [@media(max-height:600px)]:pb-5">
      <div className="relative size-[114px] [@media(max-height:560px)]:size-16">
        <div className="flex size-full overflow-hidden rounded-full border border-line-strong/80 bg-surface [&_.buddy-mark-media]:filter-none">
          <BuddyMark
            size="fill"
            phase={activity?.phase ?? 'idle'}
            actionKind={visual.actionKind}
            clipOverride={visual.clip}
            showShadow={false}
            showAura={false}
          />
        </div>
        <button
          type="button"
          title={t('workbench.avatar')}
          aria-label={t('workbench.avatar')}
          onClick={() => {
            onLeave();
            emitBuddySignal({ kind: 'edit-avatar' });
          }}
          className="absolute -right-1 -bottom-1 z-10 grid size-8 place-items-center rounded-full border-2 border-surface bg-surface-muted hover:bg-surface-active"
        >
          <Pencil size={13} />
        </button>
      </div>
      <h2
        title={name}
        className="mt-1.5 max-w-full truncate text-[1.1875rem] leading-7 font-semibold"
      >
        {name}
      </h2>
      {connected && (
        <p role="status" className="mb-1 text-xs text-ink-tertiary">
          {status}
        </p>
      )}
      <Link
        to="/settings?page=remote"
        className="flex items-center gap-1 text-base leading-5 text-ink-secondary hover:text-ink"
      >
        <span
          className={cn(
            'grid size-3.5 place-items-center rounded-full text-white',
            connected ? 'bg-accent' : 'bg-ink-tertiary',
          )}
        >
          <Zap size={9} fill="currentColor" />
        </span>
        {t(connected ? 'workbench.connected' : 'workbench.disconnected')}
      </Link>
    </header>
  );
}

function Preferences() {
  const { t } = useTranslation();
  const profile = useCompanyProfile();
  return (
    <>
      <SettingLink page="company" icon={SlidersHorizontal} />
      <dl className="mb-3 space-y-2 px-2 py-1 text-sm text-ink-secondary">
        <div className="flex justify-between">
          <dt>{t('settings.company.replyTone')}</dt>
          <dd>{t('settings.company.tone.' + profile.replyTone)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>{t('settings.company.replyDetail')}</dt>
          <dd>{t('settings.company.detail.' + profile.replyDetail)}</dd>
        </div>
      </dl>
      <SettingLink page="memory" icon={Brain} />
      <SettingLink page="workspaceRules" icon={List} />
    </>
  );
}

function SettingLink({
  page,
  icon: Icon,
}: {
  page: 'company' | 'memory' | 'workspaceRules' | 'runtime' | 'localCapabilities' | 'remote';
  icon: typeof List;
}) {
  const { t } = useTranslation();
  return (
    <Link
      className="flex items-center gap-3 rounded-xl px-2 py-3 text-base font-medium hover:bg-surface-muted"
      to={'/settings?page=' + page}
    >
      <Icon size={16} />
      {t('settings.page.' + page)}
      <ChevronRight className="ml-auto text-ink-tertiary" size={15} />
    </Link>
  );
}
