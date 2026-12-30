import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathsFor } from './appPaths';
import { connectAssistant } from './assistantRuntime';
import { ChatService } from './chat/chatService';
import { openCompanyDatabase, type CompanyDatabase } from './data/companyDatabase';
import { ThreadRepository } from './data/threadRepository';
import { MarkdownMemoryStore } from './memory/markdownMemoryStore';
import { MemoryReflector } from './memory/memoryReflector';
import type { RouterHost } from './router/routerHost';
import type { WorkService } from './work/workService';

describe('connectAssistant 新对话', () => {
  let rootDir: string;
  let db: CompanyDatabase;
  let chat: ChatService;
  let threads: ThreadRepository;
  let store: MarkdownMemoryStore;
  let reflector: MemoryReflector;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'opc-new-chat-'));
    db = openCompanyDatabase(path.join(rootDir, 'company.db'));
    chat = new ChatService({ agents: [], conversations: [], db });
    threads = new ThreadRepository(db);
    store = new MarkdownMemoryStore(path.join(rootDir, 'memory'));
    store.ensureInitialized();
  });

  afterEach(() => {
    reflector?.dispose();
    db.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  function setup(complete: ConstructorParameters<typeof MemoryReflector>[0]['complete']) {
    const conversationId = chat.ensureAssistant();
    reflector = new MemoryReflector({
      store,
      complete,
      readMessagesSince: (afterId, limit) => {
        const messages = chat.readRecentTranscriptForReflection(conversationId, 80);
        const start = messages.findIndex((message) => message.id === afterId) + 1;
        return messages.slice(start).slice(0, limit ?? 40);
      },
    });
    const abortActiveThreads = vi.fn(async () => ({
      abortedThreads: 1,
      abortedTasks: 1,
    }));
    const resetContext = vi.fn(async () => ({ ok: true }));
    const { routerControls } = connectAssistant({
      chat,
      work: { abortActiveThreads } as unknown as WorkService,
      threads,
      memoryReflector: reflector,
      appPaths: pathsFor(rootDir),
      goalRouter: {
        interrupt: vi.fn(async () => true),
        resetContext,
        router: { busy: false },
        session: { busy: false },
      } as unknown as RouterHost,
      pushTick: vi.fn(),
    });
    return { conversationId, routerControls, abortActiveThreads, resetContext };
  }

  it('记忆模型尚未返回时已清空界面消息、归档工作线并完成重置', async () => {
    const response = Promise.withResolvers<string>();
    const complete = vi.fn<ConstructorParameters<typeof MemoryReflector>[0]['complete']>(
      () => response.promise,
    );
    const { conversationId, routerControls, abortActiveThreads, resetContext } = setup(complete);
    chat.sendMessage({ conversationId, text: '我叫阿青' });
    threads.createThread({ title: '上一轮工作' });
    try {
      const result = await routerControls.resetContext({ clearHistory: true });
      expect(result).toMatchObject({
        ok: true,
        clearedMessages: 1,
        abortedThreads: 1,
        archivedThreads: 1,
      });
      expect(chat.getSnapshot().conversations[0]?.messages).toEqual([]);
      expect(chat.readRecentTranscriptForReflection(conversationId)).toEqual([]);
      expect(abortActiveThreads).toHaveBeenCalledOnce();
      expect(resetContext).toHaveBeenCalledWith({ reflectMemory: false });
      await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce());
      expect(reflector.isReflecting()).toBe(true);
      expect(complete.mock.calls[0][0].userPrompt).toContain('我叫阿青');
      response.resolve(
        JSON.stringify({
          userUpdates: [{ section: '身份与角色', text: '阿青', evidence: '我叫阿青' }],
        }),
      );
      await vi.waitFor(() => expect(reflector.isReflecting()).toBe(false));
      expect(store.renderRouterStandingBlock()).toContain('阿青');
      expect(chat.getSnapshot().conversations[0]?.messages).toEqual([]);
    } finally {
      response.resolve('{}');
      await vi.waitFor(() => expect(reflector.isReflecting()).toBe(false));
    }
  });

  it('取消整理时保留长期记忆，并继续遵守保留聊天历史与运行任务选项', async () => {
    const complete = vi.fn(async () => '{}');
    const { conversationId, routerControls, abortActiveThreads } = setup(complete);
    chat.sendMessage({ conversationId, text: '本轮无需整理' });
    store.addRule('默认中文回答');
    reflector.recordSignal({ origin: 'correction', text: '不保存本轮' });
    const result = await routerControls.resetContext({
      clearHistory: false,
      reflectMemory: false,
      abortRunningTasks: false,
      handoff: '新焦点',
    });
    expect(result).toMatchObject({
      ok: true,
      clearedMessages: 0,
      abortedThreads: 0,
    });
    expect(abortActiveThreads).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(reflector.isReflecting()).toBe(false);
    expect(chat.getSnapshot().conversations[0]?.messages).toHaveLength(1);
    expect(store.readState().pendingSignals).toEqual([]);
    expect(store.listRules()).toEqual(['默认中文回答']);
  });
});
