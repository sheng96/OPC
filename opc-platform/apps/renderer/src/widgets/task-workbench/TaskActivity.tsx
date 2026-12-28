import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock3,
  MessageCircleQuestion,
  ShieldCheck,
} from 'lucide-react';
import type { Agent, RouterSchedule, WorkTask } from '@opc/shared/domain';
import {
  describeScheduleRule,
  formatScheduleDateTime,
  scheduleShortcutOf,
  sortSchedulesForDisplay,
} from '@opc/shared/schedules';
import { appTimeZone } from '@/shared/lib/appTime';
import type { WorkTransport } from '@/shared/api/workTransport';
import {
  groupActivityDays,
  type TaskWorkbenchGroups,
  type WorkbenchAction,
} from './taskWorkbenchModel';
import { TaskRow } from './TaskRow';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="group/section mb-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-base font-semibold select-none">
        {title}
        <ChevronDown
          size={15}
          className="-rotate-90 transition-transform group-open/section:rotate-0"
        />
      </summary>
      <div className="mt-1">{children}</div>
    </details>
  );
}

export function ScheduledTasks({ plans, now }: { plans: readonly RouterSchedule[]; now: number }) {
  const { t, i18n } = useTranslation();
  const active = sortSchedulesForDisplay(
    plans.filter((plan) => plan.status === 'active'),
    'live',
  );
  const all = (
    <Link
      to="/schedules"
      className="block rounded-lg py-1.5 text-center text-sm font-medium hover:bg-surface-muted"
    >
      {t('workbench.allPlans')}
    </Link>
  );
  if (!active.length) return <div className="mb-3">{all}</div>;
  return (
    <Section title={t('workbench.plans', { count: active.length })}>
      {active.slice(0, 3).map((plan) => (
        <Link
          key={plan.id}
          to={'/schedules?' + new URLSearchParams({ plan: plan.id })}
          className="-mx-1.5 flex gap-2 rounded-xl px-1.5 py-2 hover:bg-surface-muted"
        >
          <span className="relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-muted text-ink-secondary">
            <CalendarDays size={21} strokeWidth={1.45} />
            <Clock3
              size={15}
              className="absolute -right-0.5 -bottom-0.5 rounded-full bg-amber-400 p-0.5 text-amber-950"
            />
          </span>
          <span className="min-w-0 text-sm leading-[1.125rem]">
            <span className="block truncate font-semibold" title={plan.title}>
              {plan.title}
            </span>
            {plan.nextRunAt != null && (
              <span className="block font-medium" title={plan.timezone}>
                {formatScheduleDateTime(plan.nextRunAt, plan.timezone, i18n.language, now)}
              </span>
            )}
            <span className="block truncate text-xs text-ink-secondary">
              {plan.rule.kind === 'once'
                ? t('schedules.ruleKinds.once')
                : scheduleShortcutOf(plan.rule)?.kind === 'daily'
                  ? t('schedules.ruleKinds.daily')
                  : describeScheduleRule(plan.rule, plan.timezone, i18n.language, now)}
            </span>
          </span>
        </Link>
      ))}
      {all}
    </Section>
  );
}

function ScheduleSection({ now }: { now: number }) {
  const { t } = useTranslation();
  const [plans, setPlans] = useState<RouterSchedule[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const router = window.opc?.router;
    if (!router) return;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const rows = await router.listSchedules();
        if (request !== generation) return;
        setPlans(rows);
        setFailed(false);
      } catch {
        if (request === generation) setFailed(true);
      }
    };
    void refresh();
    const off = router.onScheduleChanged(refresh);
    return () => {
      generation++;
      off();
    };
  }, [attempt]);
  return (
    <>
      {failed && (
        <button
          type="button"
          className="w-full py-2 text-xs text-danger"
          onClick={() => setAttempt((old) => old + 1)}
        >
          {t('workbench.plansFailed')}
        </button>
      )}
      <ScheduledTasks plans={failed ? [] : plans} now={now} />
    </>
  );
}

export function ActionList({
  actions,
  onLeave,
}: {
  actions: WorkbenchAction[];
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Section title={t('workbench.pending')}>
      {actions.map((action) => {
        const Icon = action.kind === 'approval' ? ShieldCheck : MessageCircleQuestion;
        return (
          <Link
            key={action.reportId}
            onClick={onLeave}
            to={
              '/chat/' +
              encodeURIComponent(action.conversationId) +
              '?' +
              new URLSearchParams({ message: action.messageId })
            }
            className="-mx-1.5 flex items-center gap-2 rounded-xl px-1.5 py-2 hover:bg-surface-muted"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-warning/10 text-warning">
              <Icon size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-sm font-semibold">{action.title}</span>
              <span className="text-xs text-ink-secondary">
                {t('workbench.' + action.kind)} {action.time}
              </span>
            </span>
            <ChevronRight className="shrink-0 text-ink-tertiary" size={15} />
          </Link>
        );
      })}
    </Section>
  );
}

interface ActivityProps {
  groups: TaskWorkbenchGroups;
  tasks: readonly WorkTask[];
  agents: readonly Agent[];
  getSubtasks: WorkTransport['getSubtasks'];
  onLeave: () => void;
}

export function TaskActivity({ groups, tasks, agents, getSubtasks, onLeave }: ActivityProps) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const zone = appTimeZone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const days = useMemo(
    () => groupActivityDays(groups.recent, now, zone, i18n.language),
    [groups.recent, now, zone, i18n.language],
  );
  return (
    <>
      <ScheduleSection now={now} />
      {groups.waiting.length > 0 && <ActionList actions={groups.waiting} onLeave={onLeave} />}
      {groups.running.length > 0 && (
        <Section title={t('workbench.active')}>
          {groups.running.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              active
              avatar={agents.find((agent) => agent.id === task.assigneeId)?.avatarUrl}
              tasks={tasks}
              getSubtasks={getSubtasks}
              onLeave={onLeave}
            />
          ))}
        </Section>
      )}
      {days.map((day) => (
        <Section key={day.key} title={day.label}>
          {day.entries.map(({ task, earlier }) => (
            <TaskRow
              key={task.id}
              task={task}
              earlier={earlier}
              tasks={tasks}
              getSubtasks={getSubtasks}
              onLeave={onLeave}
            />
          ))}
        </Section>
      ))}
      {!groups.waiting.length && !groups.running.length && !days.length && (
        <p className="py-5 text-center text-sm text-ink-tertiary">{t('workbench.empty')}</p>
      )}
    </>
  );
}
