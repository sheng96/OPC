import { useEffect, useState } from 'react';
import { CircleCheck, CircleMinus, CircleAlert, FileText, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TaskArtifact, WorkTask } from '@opc/shared/domain';
import { classifyLibraryMedia, type LibraryMediaEntry } from '@opc/shared/libraryEntries';
import { resolveToolActionKind, type BuddyActionKind } from '@opc/shared/buddyActions';
import { Avatar } from '@/entities/agent/ui/Avatar';
import { DesktopMediaPreviewDialog } from '@/features/library/ui/DesktopMediaPreviewDialog';
import type { WorkTransport } from '@/shared/api/workTransport';
import { formatAppTime } from '@/shared/lib/appTime';
import { cn } from '@/shared/lib/cn';
import { openDocPreview } from '@/shared/model/docPreviewStore';

interface TaskRowProps {
  task: WorkTask;
  earlier?: WorkTask[];
  active?: boolean;
  avatar?: string;
  tasks: readonly WorkTask[];
  getSubtasks: WorkTransport['getSubtasks'];
  onLeave: () => void;
}

const toolLabels: Partial<Record<BuddyActionKind, string>> = {
  video_gen: 'buddy.bubble.videoGen',
  image_gen: 'buddy.bubble.imageGen',
  searching: 'buddy.bubble.searching',
  reading_docs: 'buddy.bubble.readingDocs',
  coding: 'buddy.bubble.coding',
  listening: 'buddy.bubble.listening',
  speaking: 'buddy.bubble.speaking',
};

function useLiveStep(task: WorkTask) {
  const [label, setLabel] = useState<string>();
  useEffect(() => {
    if (task.status !== 'running') return;
    return window.opc?.work?.onProgress((event) => {
      if (event.taskId !== task.id) return;
      const action =
        event.state === 'running' && event.phase === 'tool_start'
          ? resolveToolActionKind(event.toolName, event.argsDigest)
          : null;
      setLabel(action ? toolLabels[action] : undefined);
    });
  }, [task.id, task.status]);
  return label;
}

function Subtasks({
  task,
  tasks,
  getSubtasks,
  expanded,
}: Pick<TaskRowProps, 'task' | 'tasks' | 'getSubtasks'> & { expanded: boolean }) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<readonly WorkTask[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const children = new Map(loaded.map((child) => [child.id, child]));
  // 初始列表有数量上限。缺少子任务时才补查，订阅中的新状态优先。
  for (const child of tasks) {
    if (
      child.parentTaskId === task.id &&
      child.updatedAt >= (children.get(child.id)?.updatedAt ?? 0)
    )
      children.set(child.id, child);
  }
  const missing = children.size < task.childCount;
  useEffect(() => {
    if (!missing) return;
    let alive = true;
    void getSubtasks(task.id)
      .then((rows) => {
        if (!alive) return;
        setLoaded(rows);
        setFailed(rows.length < task.childCount);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [getSubtasks, task.id, task.childCount, missing, attempt]);
  const items = [...children.values()];
  const done = items.filter(
    (child) => child.status === 'accepted' || child.status === 'delivered',
  ).length;
  return (
    <div className="ml-11 pb-1 text-xs text-ink-secondary">
      {missing
        ? t('workbench.children', { count: task.childCount })
        : t('workbench.subtasks', { done, total: items.length })}
      {missing && failed && (
        <button
          type="button"
          className="ml-2 text-accent"
          onClick={() => {
            setFailed(false);
            setAttempt((prev) => prev + 1);
          }}
        >
          {t('workbench.retry')}
        </button>
      )}
      {expanded &&
        items.map((child) => (
          <div key={child.id} className="mt-1 flex justify-between gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{child.title}</span>
            <span className="shrink-0">{t('workbench.status.' + child.status)}</span>
          </div>
        ))}
    </div>
  );
}

function TaskResults({ task, onLeave }: Pick<TaskRowProps, 'task' | 'onLeave'>) {
  const { t, i18n } = useTranslation();
  const [media, setMedia] = useState<LibraryMediaEntry | null>(null);
  const openFile = (file: TaskArtifact) => {
    const title = file.relPath.split(/[\\/]/).pop() || file.relPath;
    const source = { kind: 'artifact', taskId: task.id, relPath: file.relPath } as const;
    const kind = classifyLibraryMedia(title);
    if (kind && kind !== 'image') {
      setMedia({
        kind,
        taskId: task.id,
        relPath: file.relPath,
        key: file.id,
        title,
        subtitle: task.title,
        sizeBytes: file.bytes,
        cacheKey: kind + ':artifact:' + task.id + ':' + file.relPath,
        orderIndex: 0,
        previewSource: source,
      });
    } else {
      onLeave();
      openDocPreview({ source, fileName: title, bytes: file.bytes });
    }
  };
  const detail =
    task.error ||
    task.answer ||
    task.acceptance?.reason ||
    task.contract?.objective ||
    task.deliverableSpec;
  return (
    <div className="space-y-1.5 py-2 text-xs leading-relaxed text-ink-secondary [overflow-wrap:anywhere]">
      <p className="text-ink-tertiary">
        {[
          task.assigneeName,
          t('workbench.status.' + task.status),
          formatAppTime(task.updatedAt, i18n.language),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {detail && <p className="whitespace-pre-wrap">{detail}</p>}
      {task.artifacts.map((file) => {
        const name = file.relPath.split(/[\\/]/).pop() || file.relPath;
        const Icon = classifyLibraryMedia(name) === 'video' ? Play : FileText;
        return (
          <button
            key={file.id}
            type="button"
            title={file.relPath}
            onClick={() => openFile(file)}
            className="flex w-full items-center gap-1.5 rounded-lg bg-surface px-2 py-1.5 text-left text-accent-ink hover:bg-surface-hover"
          >
            <Icon size={13} className="shrink-0" />
            <span className="truncate">{t('workbench.file', { name })}</span>
          </button>
        );
      })}
      {task.steps.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1">{t('workbench.steps')}</summary>
          <ol className="space-y-1.5 border-l border-line-strong pl-2">
            {task.steps.map((step, index) => (
              <li key={index}>
                <time className="mr-1 text-ink-tertiary">
                  {formatAppTime(step.at, i18n.language)}
                </time>
                {step.text}
              </li>
            ))}
          </ol>
        </details>
      )}
      {media && <DesktopMediaPreviewDialog item={media} onClose={() => setMedia(null)} />}
    </div>
  );
}

export function TaskRow({
  task,
  earlier = [],
  active = false,
  avatar,
  tasks,
  getSubtasks,
  onLeave,
}: TaskRowProps) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const step = useLiveStep(task);
  const error = task.status === 'failed' || task.status === 'rejected';
  const Icon = error ? CircleAlert : task.status === 'cancelled' ? CircleMinus : CircleCheck;
  const status = t('workbench.status.' + task.status);
  const summary = active
    ? step
      ? t(step)
      : task.steps.at(-1)?.text
    : task.error ||
      task.answer ||
      task.contract?.objective ||
      task.artifacts[0]?.relPath ||
      task.deliverableSpec;
  return (
    <div className="py-0.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-2 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-surface-muted"
      >
        {active ? (
          <Avatar
            name={task.assigneeName || 'Buddy'}
            src={avatar}
            size="sm"
            className="m-0.5"
            status={task.status === 'running' ? 'working' : undefined}
          />
        ) : (
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-xl bg-surface-muted',
              error && 'bg-danger/10 text-danger',
            )}
            title={status}
          >
            <Icon size={16} strokeWidth={1.7} />
          </span>
        )}
        <span className="min-w-0 flex-1 text-xs leading-4 text-ink-secondary">
          <span className="flex gap-1.5 text-sm leading-[1.125rem] font-semibold text-ink">
            <span title={task.title} className={expanded ? '[overflow-wrap:anywhere]' : 'truncate'}>
              {task.title}
            </span>
            {earlier.length > 0 && (
              <span className="shrink-0 text-xs font-normal text-ink-tertiary">
                {t('workbench.rounds', { count: earlier.length + 1 })}
              </span>
            )}
          </span>
          <span className={cn('block truncate', error && 'text-danger')} title={summary}>
            {summary || status}
          </span>
          <span className="block truncate text-ink-tertiary">
            {[
              active && task.assigneeName,
              (active || error || task.status === 'cancelled') && summary && status,
              formatAppTime(task.updatedAt, i18n.language),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </button>
      {task.childCount > 0 && (active || expanded) && (
        <Subtasks task={task} tasks={tasks} getSubtasks={getSubtasks} expanded={expanded} />
      )}
      {expanded && (
        <div className="mt-1 mb-2 ml-11 divide-y divide-line rounded-xl bg-surface-muted px-2.5">
          {[task, ...earlier].map((item) => (
            <TaskResults key={item.id} task={item} onLeave={onLeave} />
          ))}
        </div>
      )}
    </div>
  );
}
