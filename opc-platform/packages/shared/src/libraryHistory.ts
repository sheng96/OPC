import type { ChatAttachmentRef, ChatContentBlock, Conversation, WorkTask } from './domain';

export interface LibraryArtifact {
  /** 服务端已结合完整任务与验收结果确认，旧版本未提供。 */
  isDeliverable?: boolean;
  taskId: string;
  taskTitle: string;
  taskUpdatedAt: number;
  relPath: string;
  bytes: number;
}

export type LibraryAttachment = Pick<ChatAttachmentRef, 'id' | 'name' | 'size' | 'mimeType'>;
export type LibraryContentBlock =
  | Extract<ChatContentBlock, { type: 'file' | 'image' | 'video' | 'audio' }>
  | { type: 'markdownImage'; url: string; alt: string };

export interface LibraryMessage {
  id: string;
  conversationId: string;
  attachments: LibraryAttachment[];
  content: LibraryContentBlock[];
}

export type LibraryCursor = { source: 'artifact' | 'message'; beforeRowId?: number };

export interface LibraryHistory {
  artifacts: LibraryArtifact[];
  messages: LibraryMessage[];
}

export interface LibraryHistoryPage extends LibraryHistory {
  nextCursor: LibraryCursor | null;
}

const FENCED_CODE_BLOCK_RE =
  /(?:^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*[\s\S]*?(?:\n[ \t]{0,3}\1[ \t]*(?=\n|$)|$)/g;
const INLINE_CODE_SPAN_RE = /(`+)[\s\S]*?\1/g;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

export function extractMarkdownImages(markdown: string): Array<{ url: string; alt: string }> {
  if (!markdown.includes('![')) return [];
  const stripped = markdown.replace(FENCED_CODE_BLOCK_RE, '\n').replace(INLINE_CODE_SPAN_RE, ' ');
  const images: Array<{ url: string; alt: string }> = [];
  for (const [, alt, target] of stripped.matchAll(MARKDOWN_IMAGE_RE)) {
    if (!target) continue;
    try {
      const url = new URL(
        target.startsWith('<') && target.endsWith('>') ? target.slice(1, -1) : target,
      );
      if (url.protocol === 'https:') images.push({ url: url.href, alt: alt?.trim() ?? '' });
    } catch {
      // 正文中的无效链接不进入产出库。
    }
  }
  return images;
}

export function collectLibraryContent(content: readonly ChatContentBlock[]): LibraryContentBlock[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: ChatContentBlock): LibraryContentBlock[] => {
    if (!block) return [];
    if (block.type === 'markdown' && typeof block.text === 'string') {
      return extractMarkdownImages(block.text).map((image) => ({
        type: 'markdownImage',
        ...image,
      }));
    }
    if (
      block.type !== 'file' &&
      block.type !== 'image' &&
      block.type !== 'video' &&
      block.type !== 'audio'
    )
      return [];
    const { source, type } = block;
    const title = typeof block.title === 'string' ? block.title : undefined;
    const alt = 'alt' in block && typeof block.alt === 'string' ? block.alt : undefined;
    if (source?.type === 'url' && typeof source.url === 'string' && type !== 'file') {
      return [{ type, source: { type: 'url', url: source.url }, alt, title }];
    }
    if (
      source?.type !== 'artifact' ||
      typeof source.taskId !== 'string' ||
      typeof source.relPath !== 'string'
    )
      return [];
    const artifact = { type: 'artifact' as const, taskId: source.taskId, relPath: source.relPath };
    if (type === 'file') {
      const name = typeof block.name === 'string' ? block.name : undefined;
      return [{ type, source: artifact, name, title }];
    }
    return [{ type, source: artifact, alt, title }];
  });
}

// 只在最近的产出发生变化时重读历史，避免流式文本的每次更新都触发分页查询。
export function libraryChangeKey(
  tasks: readonly WorkTask[],
  conversations: readonly Conversation[] = [],
): string {
  return JSON.stringify([
    tasks
      .filter((task) => task.artifacts?.length)
      .map((task) => [task.id, task.title, task.artifacts, task.contract?.outputs]),
    conversations.flatMap((conversation) =>
      conversation.messages.flatMap((message) => {
        if (message.streaming) return [];
        const blocks = collectLibraryContent(message.content ?? []);
        if (!blocks.length && !message.attachments?.length) return [];
        return [
          [message.id, blocks, message.attachments?.map((item) => [item.id, item.availability])],
        ];
      }),
    ),
  ]);
}

export async function loadLibraryHistory(
  listPage: (cursor?: LibraryCursor) => Promise<LibraryHistoryPage>,
  signal: AbortSignal,
): Promise<LibraryHistory> {
  const history: LibraryHistory = { artifacts: [], messages: [] };
  let cursor: LibraryCursor | undefined;
  do {
    signal.throwIfAborted();
    const page = await listPage(cursor);
    signal.throwIfAborted();
    history.artifacts.push(...page.artifacts);
    history.messages.push(...page.messages);
    const next = page.nextCursor;
    if (
      next &&
      cursor &&
      (next.source === cursor.source
        ? next.beforeRowId === undefined || next.beforeRowId >= (cursor.beforeRowId ?? Infinity)
        : next.source !== 'message')
    ) {
      throw new Error('产出库分页未向前推进');
    }
    cursor = next ?? undefined;
  } while (cursor);
  return history;
}
