import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MobileUserMessageBubble } from './MobileChatPage';
import { MobileReactionsBar, MobileReactionSheet } from '../components/MobileReactionTray';

vi.mock('../app/RemoteContext', () => ({
  useRemote: () => ({ prefs: { language: 'zh-CN' } }),
}));

describe('手机引用与表情展示', () => {
  it('显示引用作者、正文和跳回原消息入口', () => {
    const html = renderToStaticMarkup(
      <MobileUserMessageBubble
        conversationId="c"
        messageId="m"
        text={'> 上次的决定\n\n补充一下'}
        quoteMeta={{ actor: 'user', messageId: 'source' }}
        assistantDisplayName="Buddy"
        onJumpToMessage={() => {}}
        onPreviewImage={() => {}}
        onPreviewDoc={() => {}}
      />,
    );
    expect(html).toContain('你回复了自己');
    expect(html).toContain('跳转到原消息');
    expect(html).toContain('上次的决定');
    expect(html).toContain('补充一下');
    expect(html).toContain('data-stacked="true"');
  });

  it('纯引用不生成空正文气泡，旧消息仍能展示', () => {
    const html = renderToStaticMarkup(
      <MobileUserMessageBubble
        messageId="m"
        text="> 旧引用"
        assistantDisplayName="Buddy"
        onPreviewImage={() => {}}
        onPreviewDoc={() => {}}
      />,
    );
    expect(html).toContain('你回复了Buddy');
    expect(html).not.toContain('buddy-user-bubble');
    expect(html).not.toContain('跳转到原消息');
  });

  it('表情可取消且显示合并计数，选择器支持搜索', () => {
    const html = renderToStaticMarkup(
      <>
        <MobileReactionsBar
          reactions={[
            { actor: 'user', emoji: '👍', createdAt: 1 },
            { actor: 'router', emoji: '👍', createdAt: 2 },
          ]}
          align="end"
          onToggle={() => {}}
          onOpenPicker={() => {}}
        />
        <MobileReactionSheet
          open={true}
          activeUserEmojis={new Set(['👍'])}
          onSelect={() => {}}
          onClose={() => {}}
        />
      </>,
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('点击取消');
    expect(html).toContain('>2<');
    expect(html).toContain('搜索或直接输入');
  });
});
