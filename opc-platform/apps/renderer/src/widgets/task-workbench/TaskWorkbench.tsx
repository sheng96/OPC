import { Link } from 'react-router-dom';
import { useChatRuntime } from '@/features/chat/model/useChatRuntime';
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Clock3, ListTodo, X } from 'lucide-react';
import { BuddyMark } from '@/shared/ui/BuddyMark';
import { useWorkRuntime } from '@/features/task/model/useWorkRuntime';
import { Avatar } from '@/entities/agent/ui/Avatar';
import { assistantName } from '@/entities/company/model/options';
import { useCompanyProfile } from '@/entities/company/model/useCompany';
import { openDocPreview } from '@/shared/model/docPreviewStore';
import { groupWorkbenchTasks, type WorkbenchAction } from './taskWorkbenchModel';
import type { WorkTask } from '@opc/shared/domain';

const STATUS: Record<WorkTask['status'], string> = {
  open: '待开始',
  running: '执行中',
  review: '审核中',
  accepted: '已完成',
  delivered: '已交付',
  rejected: '已退回',
  failed: '执行失败',
  cancelled: '已取消',
};

function TaskRow({ task }: { task: WorkTask }) {
  const [expanded, setExpanded] = useState(false);
  const detail = task.error || task.steps.at(-1)?.text || task.deliverableSpec;
  return (
    <li className="overflow-hidden rounded-xl border border-line/70 bg-surface/75">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-surface-hover"
      >
        <Avatar
          name={task.assigneeName || '执行体'}
          size="xs"
          status={task.status === 'running' ? 'working' : undefined}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-ink">{task.title}</span>
          <span className="mt-0.5 block truncate text-2xs text-ink-tertiary">
            {task.assigneeName || 'Buddy'} · {STATUS[task.status]}
          </span>
          {task.status === 'running' && task.steps.length > 0 ? (
            <span className="mt-1 block truncate text-2xs text-ink-secondary">
              {task.steps.at(-1)?.text}
            </span>
          ) : null}
        </span>
        <ChevronDown
          className={
            'mt-0.5 size-3.5 shrink-0 text-ink-quaternary transition-transform ' +
            (expanded ? 'rotate-180' : '')
          }
        />
      </button>
      {expanded ? (
        <div className="border-t border-line/60 px-3 py-2.5 text-2xs leading-relaxed text-ink-secondary">
          <p>{detail}</p>
          {task.childCount > 0 ? (
            <p className="mt-1 text-ink-tertiary">包含 {task.childCount} 个子任务</p>
          ) : null}
          {task.artifacts.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {task.artifacts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    openDocPreview({
                      source: { kind: 'artifact', taskId: task.id, relPath: item.relPath },
                      fileName: item.relPath.split(/[\\/]/).pop() || item.relPath,
                      bytes: item.bytes,
                    })
                  }
                  className="max-w-full truncate rounded-md border border-line px-2 py-1 text-2xs text-accent hover:bg-surface-hover"
                >
                  查看 {item.relPath}
                </button>
              ))}
            </div>
          ) : null}
          <p className="mt-1 text-ink-quaternary">
            更新于{' '}
            {new Date(task.updatedAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        </div>
      ) : null}
    </li>
  );
}

export function TaskWorkbench() {
  const [open, setOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { tasks } = useWorkRuntime();
  const profile = useCompanyProfile();
  const name = assistantName(profile);
  const { conversations } = useChatRuntime();
  const groups = useMemo(() => groupWorkbenchTasks(tasks, conversations), [tasks, conversations]);
  const count = groups.waiting.length + groups.running.length;

  return (
    <>
      <button
        type="button"
        aria-label="展开任务工作台"
        onClick={() => {
          setOpen(true);
          setDrawerOpen(true);
        }}
        className={
          'absolute right-2 top-2 z-20 flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-secondary shadow-card hover:bg-surface-hover ' +
          (open ? 'xl:hidden' : '')
        }
      >
        <ListTodo className="size-4" />
        {count > 0 ? (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-accent px-1 text-center text-[9px] font-bold text-white">
            {count}
          </span>
        ) : null}
      </button>
      <aside
        className={
          open
            ? 'relative z-10 hidden w-[310px] shrink-0 flex-col border-l border-line/70 bg-panel/90 xl:flex'
            : 'hidden'
        }
      >
        <WorkbenchContent
          name={name}
          count={count}
          waiting={groups.waiting}
          running={groups.running}
          recent={groups.recent}
          onClose={() => setOpen(false)}
        />
      </aside>
      {drawerOpen && open ? (
        <div
          className="fixed inset-0 z-[80] bg-black/35 xl:hidden"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setDrawerOpen(false);
              setOpen(false);
            }
          }}
        >
          <aside className="absolute inset-y-0 right-0 flex w-[min(360px,90vw)] flex-col border-l border-line bg-panel shadow-xl">
            <WorkbenchContent
              name={name}
              count={count}
              waiting={groups.waiting}
              running={groups.running}
              recent={groups.recent}
              onOpenAction={() => setDrawerOpen(false)}
              onClose={() => {
                setDrawerOpen(false);
                setOpen(false);
              }}
            />
          </aside>
        </div>
      ) : null}
    </>
  );
}

function WorkbenchContent({
  name,
  count,
  waiting,
  running,
  recent,
  onOpenAction,
  onClose,
}: {
  name: string;
  count: number;
  waiting: WorkbenchAction[];
  onOpenAction?: () => void;
  running: WorkTask[];
  recent: WorkTask[];
  onClose: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2.5 border-b border-line/70 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft">
            <BuddyMark size="sm" animated={false} showShadow={false} showAura={false} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-ink">{name}</span>
            <span className="block text-2xs text-ink-tertiary">
              {count
                ? running.length + ' 项进行中 · ' + waiting.length + ' 项待处理'
                : '任务工作台'}
            </span>
          </span>
        </div>
        <button
          type="button"
          aria-label="收起任务工作台"
          onClick={onClose}
          className="hidden rounded-md p-1 text-ink-tertiary hover:bg-surface-hover xl:block"
        >
          <ChevronRight className="size-4" />
        </button>
        <button
          type="button"
          aria-label="关闭任务工作台"
          onClick={onClose}
          className="rounded-md p-1 text-ink-tertiary hover:bg-surface-hover xl:hidden"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
        <TaskGroup
          title="待你处理"
          tasks={waiting}
          onOpenAction={onOpenAction}
          empty="目前没有需要你处理的任务"
        />
        <TaskGroup title="正在执行" tasks={running} empty="当前没有进行中的任务" />
        <TaskGroup title="最近任务" tasks={recent} empty="完成的任务会显示在这里" recent />
      </div>
      <div className="flex items-center gap-1.5 border-t border-line/60 px-3 py-2 text-3xs text-ink-quaternary">
        <Clock3 className="size-3" />
        状态随任务更新
      </div>
    </div>
  );
}

function TaskGroup({
  title,
  tasks,
  empty,
  onOpenAction,
  recent = false,
}: {
  title: string;
  tasks: (WorkTask | WorkbenchAction)[];
  onOpenAction?: () => void;
  empty: string;
  recent?: boolean;
}) {
  return (
    <section>
      <h2 className="mb-2 flex items-center justify-between px-1 text-2xs font-semibold tracking-wide text-ink-tertiary">
        <span>{title}</span>
        {recent ? <span className="font-normal">最近 5 项</span> : null}
      </h2>
      {tasks.length ? (
        <ul className="space-y-2">
          {tasks.map((task) =>
            'reportId' in task ? (
              <li key={task.reportId}>
                <Link
                  to={
                    '/chat/' +
                    encodeURIComponent(task.conversationId) +
                    '?' +
                    new URLSearchParams({ message: task.messageId })
                  }
                  onClick={onOpenAction}
                  className="flex items-center gap-2.5 rounded-xl border border-line/70 bg-surface/75 px-3 py-2.5 hover:bg-surface-hover"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-ink">
                      {task.title}
                    </span>
                    <span className="mt-0.5 block text-2xs text-accent">
                      {{ approval: '待审批', question: '待回答', report: '待确认' }[task.kind]} ·
                      前往对话
                    </span>
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-ink-quaternary" />
                </Link>
              </li>
            ) : (
              <TaskRow key={task.id} task={task} />
            ),
          )}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-line/80 px-3 py-3 text-2xs text-ink-quaternary">
          {empty}
        </p>
      )}
    </section>
  );
}
