import path from 'node:path';
import { MAX_CHAT_ATTACHMENTS_PER_MESSAGE, type Worker, type WorkThread } from '@opc/shared/domain';
import type { ResetChatOptions } from '@opc/shared/ipc';
import type { AppPaths } from './appPaths';
import type { ChatService } from './chat/chatService';
import {
  referencedConversationArtifacts,
  referencedConversationUserAttachments,
} from './chat/conversationArtifacts';
import type { CompanyDatabase } from './data/companyDatabase';
import { ThreadRepository } from './data/threadRepository';
import type { MarkdownMemoryStore } from './memory/markdownMemoryStore';
import type { MemorySearchIndex } from './memory/memorySearchIndex';
import { MemoryReflector } from './memory/memoryReflector';
import type { ModelConfigService } from './models/modelConfigService';
import type { RouterHost } from './router/routerHost';
import { createLineOpener } from './router/workDispatch';
import { pickWorker } from './work/workerPool';
import type { WorkService } from './work/workService';

/**
 * 全新安装时唯一需要的那个执行体。
 *
 * 界面上已经没有招聘、部门和组织架构了，但派活仍然需要一个执行体：模型、工具
 * 策略、技能都挂在 `worker` 行上。所以首次运行只建**一个**，而不是塞一个演示公司。
 *
 * 幂等：已经有执行体就返回第一个，重复调用不会多出第二个。
 */
const DEFAULT_EXECUTOR = {
  name: '小助手',
  template: 'research',
  // 三个模板都要能落在它身上：pickWorker 命中不了别人时也必须有人能干。
  skills: ['TypeScript', 'Node.js', 'Python', '调研', '写作', '分析', '部署', '运维'],
} as const;

export function seedExecutor(db: CompanyDatabase): Worker {
  const threads = new ThreadRepository(db);
  const existing = threads.listAllWorkers()[0];
  if (existing) return existing;
  return threads.createWorker({
    name: DEFAULT_EXECUTOR.name,
    template: DEFAULT_EXECUTOR.template,
    skills: [...DEFAULT_EXECUTOR.skills],
  });
}

export function createMemoryReflector(memoryStore: MarkdownMemoryStore, memoryIndex: MemorySearchIndex, modelConfig: ModelConfigService, chat: ChatService) {
  return new MemoryReflector({
    store: memoryStore,
    index: memoryIndex,
    complete: async ({ systemPrompt, userPrompt }) => {
      const defaults = modelConfig.getDefaults().llm;
      if (!defaults) throw new Error('未配置默认 LLM 模型');
      const models = await modelConfig.ensureLiveModels();
      const model = models.getModel(defaults.providerId, defaults.modelId);
      if (!model) throw new Error('找不到模型');
      const answer = await models.complete(model, {
        systemPrompt,
        messages: [{ role: 'user', content: [{ type: 'text', text: userPrompt }] }],
      } as never);
      return ((answer as { content?: { type: string; text?: string }[] }).content ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text ?? '')
        .join('');
    },
    readMessagesSince: (afterMessageId, limit = 40) => {
      const assistantId = chat.ensureAssistant();
      if (!assistantId) return [];
      const transcript = chat.readRecentTranscriptForReflection(
        assistantId,
        Math.max(limit * 2, 80),
      );
      if (!afterMessageId) return transcript.slice(-limit);
      const idx = transcript.findIndex((m) => m.id === afterMessageId);
      const slice = idx >= 0 ? transcript.slice(idx + 1) : transcript.slice(-limit);
      return slice.slice(0, limit);
    },
  });
}

export function openWorkerLine(threads: ThreadRepository, work: WorkService) {
  return createLineOpener({
    threads,
    createTask: work.createTask,
    // 启动但不等待：派活是异步的，Router 拿到 id 就结束这一轮（§4.1）。
    startTask: (taskId) => work.runTask(taskId),
    // 谁来干：按模板匹配技能，而不是"名单里的第一个"。
    resolveWorker: ({ threadId, template, hint }) => {
      const templates = threads.listTemplateWorkers();
      const pool = templates.length > 0 ? templates : threads.listAllWorkers();
      const people = pool.map((worker) => ({
        ownerId: worker.id,
        name: worker.name,
        skills: worker.skills,
      }));
      const picked = pickWorker(people, template, hint);
      if (!picked) return null;
      const worker = threads.ensureWorker({
        threadId,
        ownerId: picked.ownerId,
        name: picked.name,
        template,
      });
      return { ownerId: picked.ownerId, workerId: worker.id };
    },
  });
}

export function connectAssistant({ chat, work, threads, memoryReflector, appPaths, goalRouter, pushTick }: {
  chat: ChatService;
  work: WorkService;
  threads: ThreadRepository;
  memoryReflector: MemoryReflector;
  appPaths: AppPaths;
  goalRouter: RouterHost;
  pushTick: () => void;
}) {
  const routerConversation = chat.ensureAssistant();
  /**
   * 你在聊天里说话 = 一条 Trigger（§3「事件驱动」）。
   *
   * 注意这里**不带 `threadKey`**：聊天是人对 Router 说话的信道，不是某条工作线的
   * 事件流。带上键的话，一旦 Router 为这个话题开过线，后面每句话都会被直通给那个
   * 执行体，Router 就再也听不到你说话了——那是把信道和执行流混成一件事。
   */
  chat.onUserMessage = ({ conversationId, text, attachments }) => {
    memoryReflector.noteUserMessage();
    const transcript = chat.readRecentTranscript(conversationId, 40);
    const priorMessages = transcript.slice(0, -1);
    const priorUserAttachments = referencedConversationUserAttachments({
      text,
      messages: priorMessages,
      hasCurrentAttachments: Boolean(attachments?.length),
    });
    const priorArtifacts = referencedConversationArtifacts({
      text,
      messages: transcript,
      workspaceRoot: appPaths.workspaceDir,
      getTask: (taskId) => work.getTask(taskId),
    });
    const comparable = (value: string) => {
      const resolved = path.resolve(value);
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    const seenPaths = new Set<string>();
    const files = [...(attachments ?? []), ...priorUserAttachments, ...priorArtifacts]
      .filter((attachment) => {
        const key = comparable(attachment.path);
        if (seenPaths.has(key)) return false;
        seenPaths.add(key);
        return true;
      })
      .slice(0, MAX_CHAT_ATTACHMENTS_PER_MESSAGE);
    threads.enqueueEvent({
      source: 'im',
      kind: 'user_message',
      payload: { text, directUser: true, ...(files.length ? { attachments: files } : {}) },
    });
    // Option A: If Router is mid-generation, preemptively abort it and prune its dead turn,
    // then immediately run a fresh tick so Router can decide steer/continue/abort/open in 1-2s.
    if (goalRouter.router.busy || goalRouter.session.busy) {
      void goalRouter
        .interrupt('user_new_message', { requeue: true })
        .catch(() => undefined)
        .finally(() => pushTick());
      return;
    }
    pushTick();
  };

  /**
   * 你在对话里丢一个目标。
   *
   * 只开线 + 写入事件，**不直接建任务**：这件事值不值得做、该给谁做，仍然是
   * Router 的决定。开线在这里做，是为了让 UI 立刻能显示它，而不是等下一轮 tick。
   */
  const startGoal = async (goal: string): Promise<WorkThread> => {
    const title = goal.split('\n')[0]?.slice(0, 60).trim() || '未命名目标';
    const thread = threads.createThread({ title, goal });
    threads.enqueueEvent({ source: 'manual', kind: 'goal', payload: { goal }, threadId: thread.id });
    // 你刚打的字不该等 20 秒：立刻推一次，剩下的交给定时器。
    pushTick();
    return thread;
  };

  const routerControls = {
    interrupt: async (reason = '用户点击停止') => {
      await goalRouter.interrupt(reason, { requeue: false }).catch(() => undefined);
      const aborted = await work.abortActiveThreads(reason);
      const conversationId = chat.ensureAssistant();
      if (conversationId) {
        chat.setActivity(conversationId, 'idle');
      }
      return { ok: true, abortedThreads: aborted.abortedThreads };
    },
    getContextStats: () => goalRouter.contextStats(),
    compactContext: () => goalRouter.compactContext(),
    resetContext: async (options?: ResetChatOptions) => {
      await goalRouter.interrupt('开启新对话', { requeue: false }).catch(() => undefined);
      let abortedThreads = 0;
      if (options?.abortRunningTasks !== false) {
        const aborted = await work.abortActiveThreads('开启新对话');
        abortedThreads = aborted.abortedThreads;
      }
      await memoryReflector.resetAfterConversationClear({
        flush: options?.reflectMemory !== false,
      });
      threads.discardPendingEvents();
      threads.clearPendingApprovals(new Set());
      const archivedThreads = threads.archiveThreads({
        includeRunning: options?.abortRunningTasks !== false,
      });
      const clearedMessages =
        options?.clearHistory !== false && chat
          ? chat.clearConversation(routerConversation)
          : 0;
      const resetResult = await goalRouter.resetContext({
        ...(options?.handoff ? { handoff: options.handoff } : {}),
        reflectMemory: false,
      });
      return {
        ...resetResult,
        clearedMessages,
        abortedThreads,
        archivedThreads,
      };
    },
  };
  return { startGoal, routerControls };
}
