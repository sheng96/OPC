import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { TaskWorkbench } from './TaskWorkbench';

vi.mock('@/entities/company/model/useCompany', () => ({ useCompanyProfile: () => ({}) }));
vi.mock('@/features/task/model/useWorkRuntime', () => ({
  useWorkRuntime: () => ({
    tasks: [
      { id: 'done', title: '已发送的日报', status: 'accepted', steps: [], artifacts: [] },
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
  expect(html).toContain('0 项进行中 · 1 项待处理');
  expect(html).toContain('href="/chat/main?message=msg%261"');
  expect(html).toContain('选择日期');
  expect(html).toContain('待回答');
  expect(html).toContain('已发送的日报');
  expect(html).toContain('已完成');
  expect(html).not.toContain('待交付');
});
