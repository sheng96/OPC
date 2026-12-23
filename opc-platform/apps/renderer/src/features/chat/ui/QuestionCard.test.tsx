import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '@/shared/i18n';
import { AssistantContent } from './AssistantContent';

function render(blocks: Parameters<typeof AssistantContent>[0]['blocks']): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
      <AssistantContent blocks={blocks} />
    </I18nextProvider>,
  );
}

const base = {
  type: 'workflow',
  reportId: 'rep-1',
  threadId: 'th-1',
  kind: 'question',
  title: '需要你回复',
  body: '要不要每个工作日早上 8:00 提醒你？',
  state: 'pending',
} as const;

describe('问题卡片的候选答案', () => {
  it('单选题渲染成可点选的候选答案，并保留自由输入', () => {
    const html = render([
      {
        ...base,
        choice: {
          multi: false,
          options: [{ label: '要', description: '每个工作日提醒' }, { label: '不用' }],
        },
      },
    ]);

    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('role="radio"');
    expect(html).toContain('要');
    expect(html).toContain('每个工作日提醒');
    expect(html).toContain('不用');
    expect(html).toContain('或者自己写下回复…');
    expect(html).not.toContain('发送选择');
  });

  it('多选题渲染成勾选，并用发送按钮汇总所选标签', () => {
    const html = render([
      {
        ...base,
        choice: { multi: true, options: [{ label: '周一' }, { label: '周三' }] },
      },
    ]);

    expect(html).toContain('候选答案（可多选）');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('周一');
    expect(html).toContain('周三');
    expect(html).toContain('发送选择');
    expect(html).toContain('disabled');
  });

  it('模型没给选项时保持原来的纯文字问答', () => {
    const html = render([base]);

    expect(html).toContain('需要你回复');
    expect(html).toContain('写下回复…');
    expect(html).not.toContain('radiogroup');
    expect(html).not.toContain('checkbox');
  });
});
