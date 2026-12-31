import { renderToStaticMarkup } from 'react-dom/server';
import type { ContextType } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { RouterSchedule } from '@opc/shared/domain';
import '@/shared/i18n';
import { ServerContext } from '@/remote/ServerConnection';
import { TaskWorkbench } from './TaskWorkbench';
import { ScheduledTasks } from './TaskActivity';

vi.mock('@/entities/company/model/useCompany', () => ({ useCompanyProfile: () => ({}) }));
vi.mock('@/features/task/model/useWorkRuntime', () => ({
  useWorkRuntime: () => ({
    tasks: [
      {
        id: 'done',
        title: '已发送的日报',
        status: 'accepted',
        updatedAt: Date.now(),
        steps: [],
        artifacts: [],
      },
      { id: 'busy', title: '查询日期', status: 'running', steps: [], artifacts: [] },
    ],
  }),
}));
vi.mock('@/features/chat/model/useChatRuntime', () => ({
  useChatRuntime: () => ({
    conversations: [
      {
        id: 'main',
        messages: [
          {
            id: 'msg&1',
            kind: 'text',
            senderId: 'router',
            content: [
              {
                type: 'workflow',
                kind: 'question',
                taskId: 'busy',
                reportId: 'q',
                state: 'pending',
                title: '选择日期',
              },
            ],
          },
        ],
      },
    ],
  }),
}));

it('links the pending request to its chat card and shows the completed result separately', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <TaskWorkbench />
    </MemoryRouter>,
  );
  expect(html).toContain('待你处理');
  expect(html).not.toContain('正在执行');
  expect(html).not.toContain('任务工作台');
  expect(html).toContain('今天');
  expect(html).toContain('在对话中更换头像');
  expect(html).toContain('审批与权限');
  expect(html).toContain('偏好与记忆');
  expect(html).toContain('href="/schedules"');
  expect(html).not.toContain('切换形象');
  expect(html).toContain('data-buddy-avatar="bear"');
  expect(html).toContain('data-buddy-clip="idle"');
  expect(html).not.toContain('buddy-mark-static');
  expect(html).not.toContain('buddy-profile-slot');
  expect(html).not.toContain('buddy-companion');
  expect(html).toContain('href="/chat/main?message=msg%261"');
  expect(html).toContain('选择日期');
  expect(html).toContain('待回答');
  expect(html).toContain('已发送的日报');
  expect(html).toContain('已完成');
  expect(html).not.toContain('待交付');
});

it('previews active plans in order and links to the right schedule, including escaped ids', () => {
  const now = Date.parse('2026-04-01T10:06:00Z');
  const plan: RouterSchedule = {
    id: 'a&b',
    title: '每日简报',
    instruction: '整理简报',
    status: 'active',
    timezone: 'UTC',
    rule: { kind: 'cron', expression: '6 10 * * *' },
    createdAt: now,
    updatedAt: now,
    nextRunAt: now + 86400000,
    lastRunAt: null,
  };
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ScheduledTasks
        now={now}
        plans={[
          { ...plan, id: 'p', title: '暂停中', status: 'paused' },
          { ...plan, id: 'z', title: '更晚', nextRunAt: now + 2 * 86400000 },
          plan,
          { ...plan, id: 'x', title: '已结束', status: 'completed' },
        ]}
      />
    </MemoryRouter>,
  );
  expect(html).toContain('2 项计划任务');
  expect(html).toContain('明天 10:06');
  expect(html).toContain('每天');
  expect(html).toContain('href="/schedules?plan=a%26b"');
  expect(html).not.toContain('暂停中');
  expect(html).not.toContain('已结束');
  expect(html.indexOf('每日简报')).toBeLessThan(html.indexOf('更晚'));
});

it('animates the profile and announces pending decisions when connected', () => {
  const session = { connection: { phase: 'connected' } } as ContextType<typeof ServerContext>;
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ServerContext.Provider value={session}>
        <TaskWorkbench
          activity={{ phase: 'working', toolName: 'web_search', updatedAt: Date.now() }}
        />
      </ServerContext.Provider>
    </MemoryRouter>,
  );
  expect(html).toContain('data-buddy-clip="waiting_user"');
  expect(html).toContain('waiting_user.webp');
  expect(html).toContain('role="status"');
  expect(html).toContain('等你确认');
  expect(html).not.toContain('buddy-mark-static');
});
