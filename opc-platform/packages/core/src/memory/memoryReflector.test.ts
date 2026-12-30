import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownMemoryStore, MAX_PLAYBOOK_ENTRIES } from './markdownMemoryStore';
import { DAY_MS } from './memoryLifecycle';
import {
  MemoryReflector,
  parsePlaybookAuditPatch,
  parseReflectionPatch,
  type TranscriptMessageForReflection,
} from './memoryReflector';
import { MemorySearchIndex } from './memorySearchIndex';

describe('MemoryReflector', () => {
  let rootDir: string;
  let store: MarkdownMemoryStore;
  let messages: TranscriptMessageForReflection[];

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-reflector-'));
    store = new MarkdownMemoryStore(rootDir);
    store.ensureInitialized();
    messages = [];
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  function makeReflector(complete: ConstructorParameters<typeof MemoryReflector>[0]['complete']) {
    return new MemoryReflector({
      store,
      idleMs: 100,
      complete,
      readMessagesSince: (afterId, limit) => {
        const start = messages.findIndex((item) => item.id === afterId) + 1;
        return messages.slice(start).slice(-(limit ?? 40));
      },
    });
  }

  it('单条自述空闲后进入画像，多轮只更新明确点名的事实，漏写或空数组不清空小节', async () => {
    vi.useFakeTimers();
    const patches = [
      {
        userUpdates: [
          { section: '身份与角色', text: '阿青', evidence: '我叫阿青' },
          { section: '身份与角色', text: '建筑师', evidence: '我是建筑师' },
        ],
      },
      {
        userSections: { 身份与角色: [] },
        userUpdates: [
          { section: '身份与角色', old: '建筑师', text: '项目经理', evidence: '我现在是项目经理' },
          { section: '身份与角色', old: '阿', text: null, evidence: '项目经理' },
          { section: '工作与本地环境', text: '常用 Windows', evidence: '常用 Windows' },
        ],
      },
      {
        userUpdates: [
          { section: '工作与本地环境', old: '常用 Windows', text: null, evidence: '不再用 Windows' },
        ],
      },
    ];
    const reflector = makeReflector(async () => JSON.stringify(patches.shift()));
    try {
      messages.push({ id: 'm1', senderId: 'user', text: '我叫阿青，我是建筑师', createdAt: 1 });
      reflector.noteUserMessage();
      await vi.advanceTimersByTimeAsync(110);
      expect(store.renderRouterStandingBlock()).toContain('建筑师');
      messages.push({
        id: 'm2',
        senderId: 'user',
        text: '我现在是项目经理，常用 Windows',
        createdAt: 2,
      });
      await reflector.reflectNow();
      expect(store.listUserEntriesWithMeta().map((item) => item.text)).toEqual([
        '阿青',
        '项目经理',
        '常用 Windows',
      ]);
      messages.push({ id: 'm3', senderId: 'user', text: '不再用 Windows', createdAt: 3 });
      await reflector.reflectNow();
      expect(store.listUserEntriesWithMeta().map((item) => item.text)).toEqual(['阿青', '项目经理']);
    } finally {
      reflector.dispose();
      vi.useRealTimers();
    }
  });

  it('手动整理已消费的历史时，只回看本人自述并无损归档旧流水账，不回放规则、专题和日志', async () => {
    const log = '2026-12-28 按用户要求部署了本地模型，随后用户决定关闭服务，设备为家用 NAS。';
    store.updateUserSection('工作与本地环境', [log, '常用 Windows']);
    store.updateUserSection('沟通与输出习惯', ['结论先行']);
    messages.push(
      { id: 'old', senderId: 'user', text: '我是景观设计师。帮我导出报表', createdAt: 1 },
      { id: 'bot', senderId: 'router', text: '我猜你是开发者', createdAt: 2 },
      ...Array.from({ length: 65 }, (_, i) => ({
        id: 'm' + i,
        senderId: 'user',
        text: '导出报表',
        createdAt: i + 3,
      })),
    );
    store.updateReflectionCursor('m64', 100);
    const complete = vi.fn(async ({ userPrompt }: { userPrompt: string }) => {
      expect(userPrompt).toContain('我是景观设计师');
      expect(userPrompt).not.toContain('导出报表');
      expect(userPrompt).not.toContain('我猜你是开发者');
      return JSON.stringify({
        userUpdates: [
          { section: '身份与角色', text: '景观设计师', evidence: '我是景观设计师' },
          { section: '工作与本地环境', text: '家用 NAS', evidence: '设备为家用 NAS' },
          { section: '身份与角色', text: '开发者', evidence: '我猜你是开发者' },
          { section: '沟通与输出习惯', text: null, old: '结论先行', evidence: '设备为家用 NAS' },
        ],
        ruleUpdates: [{ text: '必须使用 NAS', evidence: '设备为家用 NAS' }],
        topicUpdates: [{ slug: 'old', content: '旧内容' }],
        dailyNote: '重复的任务摘要',
      });
    });
    const reflector = makeReflector(complete);
    const run = await reflector.reflectNow();
    expect(run.changedFiles.sort()).toEqual(['USER.md', 'archive/USER-expired.md']);
    expect(store.readDoc('archive/USER-expired.md').content).toContain(log);
    expect(store.listUserEntriesWithMeta().map((entry) => entry.text)).toEqual([
      '景观设计师',
      '常用 Windows',
      '家用 NAS',
      '结论先行',
    ]);
    expect(store.readState().lastReflectedMessageId).toBe('m64');
    expect(store.readState().lastReflectedAt).toBe(100);
    expect((await reflector.reflectNow()).status).toBe('skipped');
    expect(store.forgetByRef('景观设计师').ok).toBe(true);
    expect((await reflector.reflectNow()).status).toBe('skipped');
    expect(store.readDoc('USER.md').content).not.toContain('景观设计师');
    expect(complete).toHaveBeenCalledTimes(1);
    reflector.dispose();
  });

  it.each([
    {},
    { userUpdates: [] },
    { userUpdates: [{ section: '工作与本地环境', evidence: '家用 NAS', text: '常用 Linux' }] },
    { userUpdates: [{ section: '沟通与输出习惯', evidence: '家用 NAS', text: '家用 NAS' }] },
  ])('整份画像都是旧记录时，空结果或无效提取不能清空原文 %#', async (patch) => {
    store.updateUserSection('工作与本地环境', ['2026-12-28 按用户要求配置家用 NAS，随后关闭服务']);
    store.updateUserSection('沟通与输出习惯', ['2026-12-28 用户要求图片只在本地处理，随后改为自行选图']);
    const before = store.readDoc('USER.md').content;
    const snapshots = store.listSnapshots();
    const reflector = makeReflector(async () => JSON.stringify(patch));
    for (let i = 0; i < 2; i++) {
      const run = await reflector.reflectNow();
      expect(store.readDoc('USER.md').content).toBe(before);
      expect(run.changedFiles).toEqual([]);
      expect(run.summary).toContain('保留原文');
    }
    expect(store.listSnapshots()).toEqual(snapshots);
    expect(store.listDocs().some((doc) => doc.relPath === 'archive/USER-expired.md')).toBe(false);
    reflector.dispose();
  });

  it('逐条归档有依据的原文，一条可提炼多个事实，保留未命中和无法唯一定位的记录', async () => {
    const first = '2026-12-28 按用户要求在家用 NAS 上安装应用，用户另有一台笔记本';
    const second = '2026-12-27 用户要求检查笔记本，随后决定改用台式机';
    const third = '2026-12-26 用户要求文件只在本地处理，随后取消任务';
    store.updateUserSection('工作与本地环境', [first, second]);
    store.updateUserSection('沟通与输出习惯', [third]);
    const before = store.readDoc('USER.md').content;
    const reflector = makeReflector(async () =>
      JSON.stringify({
        userUpdates: [
          { section: '工作与本地环境', evidence: '在家用 NAS 上安装应用', text: '家用 NAS' },
          { section: '工作与本地环境', evidence: '用户另有一台笔记本', text: '另有一台笔记本' },
          { section: '工作与本地环境', evidence: '笔记本', text: '笔记本' },
        ],
      }),
    );
    const run = await reflector.reflectNow();
    expect(run.changedFiles.sort()).toEqual(['USER.md', 'archive/USER-expired.md']);
    expect(store.listUserEntriesWithMeta().map((e) => e.text)).toEqual([
      second, '家用 NAS', '另有一台笔记本', third,
    ]);
    const archive = store.readDoc('archive/USER-expired.md').content;
    expect(archive).toContain(first);
    expect(archive).not.toContain(second);
    expect(archive).not.toContain(third);
    const snapshot = store.listSnapshots().find((s) => s.reason === 'housekeeping:profile-logs');
    expect(store.rollbackSnapshot(snapshot!.id).ok).toBe(true);
    expect(store.readDoc('USER.md').content).toBe(before);
    reflector.dispose();
  });

  it('模型等待期间手动修改的旧记录不被覆盖，也不补回已删除的内容', async () => {
    store.updateUserSection('工作与本地环境', ['2026-12-28 按用户要求配置家用 NAS']);
    const reflector = makeReflector(async () => {
      store.updateUserSection('工作与本地环境', ['平时用笔记本']);
      return JSON.stringify({
        userUpdates: [{ section: '工作与本地环境', evidence: '配置家用 NAS', text: '家用 NAS' }],
      });
    });
    expect((await reflector.reflectNow()).changedFiles).toEqual([]);
    expect(store.listUserEntriesWithMeta().map((e) => e.text)).toEqual(['平时用笔记本']);
    reflector.dispose();
  });

  it('新对话提取的其他事实不能挤掉一整条待核实的旧记录', async () => {
    const log = '2026-12-28 用户要求配置本地服务' + '补充资料'.repeat(235);
    store.updateUserSection('工作与本地环境', [log]);
    const before = store.readDoc('USER.md').content;
    expect(before).toContain(log);
    const text = '我常用' + '某工作软件'.repeat(18);
    messages.push({ id: 'm1', senderId: 'user', text, createdAt: 1 });
    const reflector = makeReflector(async () =>
      JSON.stringify({ userUpdates: [{ section: '工作与本地环境', text, evidence: text }] }),
    );
    await reflector.reflectNow();
    expect(store.readDoc('USER.md').content).toContain(log);
    reflector.dispose();
  });

  it('旧版清空后的快照和归档均可恢复，重新整理不会再次移走无法提炼的内容', async () => {
    const log = '2026-12-28 按用户要求安装本地工具，随后取消';
    store.updateUserSection('工作与本地环境', [log]);
    const original = store.readDoc('USER.md').content;
    store.archiveUserEntries(store.listUserEntriesWithMeta(), 'housekeeping:profile-logs');
    const snapshot = store.listSnapshots().find((s) => s.reason === 'housekeeping:profile-logs');
    expect(store.listUserEntriesWithMeta()).toEqual([]);
    expect(store.rollbackSnapshot(snapshot!.id).ok).toBe(true);
    expect(store.readDoc('USER.md').content).toBe(original);
    store.updateUserSection('工作与本地环境', []);
    expect(store.restoreArchivedDoc('archive/USER-expired.md').ok).toBe(true);
    const reflector = makeReflector(async () => '{}');
    await reflector.reflectNow();
    expect(store.readDoc('USER.md').content).toBe(original);
    reflector.dispose();
  });

  it('与画像无关的任务不能充当撤销身份的依据，手写的小节和前言随正常更新保留', async () => {
    const profile = '# 我的信息\n\n保留前言\n\n## 身份与角色\n- 教师\n\n## 其他\n- 手写内容\n';
    store.writeDoc('USER.md', profile);
    messages.push({ id: 'm1', senderId: 'user', text: '删除临时文件，我常用 Linux', createdAt: 1 });
    const reflector = makeReflector(async () =>
      JSON.stringify({
        userUpdates: [
          { section: '身份与角色', old: '教师', text: null, evidence: '删除临时文件' },
          { section: '工作与本地环境', text: '常用 Linux', evidence: '我常用 Linux' },
        ],
      }),
    );
    await reflector.reflectNow();
    const content = store.readDoc('USER.md').content;
    expect(content).toContain(profile);
    expect(content).toContain('常用 Linux');
    reflector.dispose();
  });

  it('任务过程、助手推测和内部信号不能成为身份或铁律，专题增量也不能覆盖旧正文', async () => {
    store.addRule('所有回复使用中文');
    store.upsertTopicDoc('album', '相册', '- 旧的命名方式');
    const log = '2026-12-28 用户要求本地筛选照片，随后用户决定自己选图';
    messages.push(
      { id: 'm1', senderId: 'user', text: '帮我筛选照片，我同事是设计师，这次用表格', createdAt: 1 },
      { id: 'm2', senderId: 'router', text: '用户是摄影师', createdAt: 2 },
    );
    const reflector = makeReflector(async () =>
      JSON.stringify({
        userUpdates: [
          { section: '身份与角色', text: '摄影师', evidence: '用户是摄影师' },
          { section: '身份与角色', text: '摄影爱好者', evidence: '帮我筛选照片' },
          { section: '身份与角色', text: '设计师', evidence: '我同事是设计师' },
          { section: '工作与本地环境', text: log, evidence: '筛选照片' },
          { section: '沟通与输出习惯', text: '照片'.repeat(100), evidence: '筛选照片' },
        ],
        ruleUpdates: [
          { text: '禁止使用云端', evidence: '内部改道' },
          { text: '一律用表格', evidence: '这次用表格' },
          { text: null, old: '中文', evidence: '筛选照片' },
        ],
        playbookUpserts: [{ section: '经验', entry: '今天筛选了照片' }],
        topicUpdates: [
          { slug: 'album', content: '- 新的存储位置', mode: 'replace' },
          { slug: 'album', content: ' ', mode: 'replace' },
        ],
        dailyNote: log,
      }),
    );
    reflector.recordSignal({ origin: 'steering', text: '内部改道' });
    const run = await reflector.reflectNow();
    expect(store.listUserEntriesWithMeta()).toEqual([]);
    expect(store.listRules()).toEqual(['所有回复使用中文']);
    expect(store.countPlaybookEntries()).toBe(0);
    expect(store.readDoc('topics/album.md').content).toContain('旧的命名方式');
    expect(store.readDoc('topics/album.md').content).toContain('新的存储位置');
    expect(run.changedFiles.some((rel) => rel.startsWith('daily/'))).toBe(true);
    messages.push({ id: 'm3', senderId: 'user', text: '帮我筛选照片', createdAt: 3 });
    expect((await reflector.reflectNow()).changedFiles).toEqual([]);
    reflector.dispose();
  });

  it('无效响应保留游标、信号和原画像，下一轮仍能补记', async () => {
    const log = '2026-12-28 用户要求部署了本地服务';
    store.updateUserSection('工作与本地环境', [log]);
    messages.push({ id: 'm1', senderId: 'user', text: '我是教师', createdAt: 1 });
    const complete = vi
      .fn()
      .mockResolvedValueOnce('无法整理')
      .mockResolvedValueOnce(
        JSON.stringify({
          userUpdates: [{ section: '身份与角色', text: '教师', evidence: '我是教师' }],
        }),
      );
    const reflector = makeReflector(complete);
    reflector.recordSignal({ origin: 'correction', text: '重新确认' });
    expect((await reflector.reflectNow()).status).toBe('failed');
    expect(store.readState().lastReflectedMessageId).toBeNull();
    expect(store.readState().pendingSignals).toHaveLength(1);
    expect(store.readDoc('USER.md').content).toContain(log);
    expect((await reflector.reflectNow()).status).toBe('done');
    expect(store.readState().lastReflectedMessageId).toBe('m1');
    expect(store.readState().pendingSignals).toHaveLength(0);
    expect(store.renderRouterStandingBlock()).toContain('教师');
    reflector.dispose();
  });

  it('整理期间到达的新自述在上一轮结束后处理，旧规则必须精确匹配才可替换', async () => {
    store.addRule('默认用中文回答');
    store.addRule('默认用中文写报告');
    messages.push({ id: 'm1', senderId: 'user', text: '你好', createdAt: 1 });
    const first = Promise.withResolvers<string>();
    const complete = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(
        JSON.stringify({
          userUpdates: [{ section: '身份与角色', text: '会计', evidence: '我是会计' }],
          ruleUpdates: [
            { old: '默认用中文', text: '默认用英语', evidence: '以后报告用英语' },
            { old: '默认用中文写报告', text: '默认用英语写报告', evidence: '以后报告用英语' },
          ],
        }),
      );
    const reflector = makeReflector(complete);
    const initial = reflector.flushBeforeCompact();
    messages.push({ id: 'm2', senderId: 'user', text: '我是会计，以后报告用英语', createdAt: 2 });
    const next = reflector.reflectNow();
    first.resolve('{}');
    await Promise.all([initial, next]);
    expect(store.readState().lastReflectedMessageId).toBe('m2');
    expect(store.renderRouterStandingBlock()).toContain('会计');
    expect(store.listRules()).toEqual(['默认用中文回答', '默认用英语写报告']);
    reflector.dispose();
  });

  it('开启新对话立即返回，后台使用旧对话快照且不消费新对话的消息或信号', async () => {
    const response = Promise.withResolvers<string>();
    const complete = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValue('{}');
    const reflector = makeReflector(complete);
    messages.push({
      id: 'old',
      senderId: 'user',
      text: '我叫阿青',
      createdAt: 1,
    });
    reflector.recordSignal({ origin: 'correction', text: '旧对话的纠偏' });
    store.updateReflectionCursor('earlier', 1);
    try {
      expect(reflector.resetAfterConversationClear({ flush: true })).toBeUndefined();
      expect(complete).not.toHaveBeenCalled();
      expect(store.readState().lastReflectedMessageId).toBeNull();
      messages = [{ id: 'new', senderId: 'user', text: '我是建筑师', createdAt: 2 }];
      reflector.recordSignal({ origin: 'correction', text: '新对话的纠偏' });
      await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
      expect(complete.mock.calls[0][0].userPrompt).toContain('我叫阿青');
      expect(complete.mock.calls[0][0].userPrompt).toContain('旧对话的纠偏');
      expect(complete.mock.calls[0][0].userPrompt).not.toContain('我是建筑师');
      expect(complete.mock.calls[0][0].userPrompt).not.toContain('新对话的纠偏');
      response.resolve(
        JSON.stringify({
          userUpdates: [{ section: '身份与角色', text: '阿青', evidence: '我叫阿青' }],
        }),
      );
      await vi.waitFor(() => expect(reflector.isReflecting()).toBe(false));
      expect(store.renderRouterStandingBlock()).toContain('阿青');
      expect(store.readState().lastReflectedMessageId).toBeNull();
      expect(store.readState().pendingSignals.map((signal) => signal.text)).toEqual(['新对话的纠偏']);
      await reflector.reflectNow();
      expect(complete.mock.calls[1][0].userPrompt).toContain('我是建筑师');
      expect(store.readState().lastReflectedMessageId).toBe('new');
      expect(store.readState().pendingSignals).toEqual([]);
    } finally {
      response.resolve('{}');
      reflector.dispose();
    }
  });

  it('已有整理尚未结束时，新对话后台快照排队补记旧消息并跳过已整理部分', async () => {
    const first = Promise.withResolvers<string>();
    const complete = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue('{}');
    const reflector = makeReflector(complete);
    messages.push({
      id: 'old-1',
      senderId: 'user',
      text: '第一条旧消息',
      createdAt: 1,
    });
    const active = reflector.flushBeforeCompact();
    try {
      messages.push({
        id: 'old-2',
        senderId: 'user',
        text: '第二条旧消息',
        createdAt: 2,
      });
      reflector.resetAfterConversationClear({ flush: true });
      messages = [{ id: 'new', senderId: 'user', text: '全新对话的消息', createdAt: 3 }];
      expect(complete).toHaveBeenCalledTimes(1);
      first.resolve('{}');
      await active;
      await vi.waitFor(() => expect(reflector.isReflecting()).toBe(false));
      expect(complete).toHaveBeenCalledTimes(2);
      expect(complete.mock.calls[1][0].userPrompt).toContain('第二条旧消息');
      expect(complete.mock.calls[1][0].userPrompt).not.toContain('第一条旧消息');
      expect(complete.mock.calls[1][0].userPrompt).not.toContain('全新对话的消息');
      expect(store.readState().lastReflectedMessageId).toBeNull();
      await reflector.reflectNow();
      expect(store.readState().lastReflectedMessageId).toBe('new');
    } finally {
      first.resolve('{}');
      reflector.dispose();
    }
  });

  it('连续开启新对话时分别保留旧对话快照，后台结果不重置最新对话的游标', async () => {
    const first = Promise.withResolvers<string>();
    const complete = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue('{}');
    const reflector = makeReflector(complete);
    try {
      messages.push({
        id: 'first',
        senderId: 'user',
        text: '第一轮对话',
        createdAt: 1,
      });
      reflector.resetAfterConversationClear({ flush: true });
      messages = [{ id: 'second', senderId: 'user', text: '第二轮对话', createdAt: 2 }];
      reflector.resetAfterConversationClear({ flush: true });
      messages = [{ id: 'third', senderId: 'user', text: '第三轮对话', createdAt: 3 }];
      await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
      expect(complete.mock.calls[0][0].userPrompt).toContain('第一轮对话');
      first.resolve('{}');
      await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
      expect(complete.mock.calls[1][0].userPrompt).toContain('第二轮对话');
      expect(complete.mock.calls[1][0].userPrompt).not.toContain('第三轮对话');
      expect(store.readState().lastReflectedMessageId).toBeNull();
      await reflector.reflectNow();
      expect(store.readState().lastReflectedMessageId).toBe('third');
    } finally {
      first.resolve('{}');
      reflector.dispose();
    }
  });

  it('不勾选记忆整理时取消待触发的整理，进行中的旧整理也不能推进新对话游标', async () => {
    const first = Promise.withResolvers<string>();
    const complete = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue('{}');
    const reflector = makeReflector(complete);
    messages.push({ id: 'old', senderId: 'user', text: '旧消息', createdAt: 1 });
    const active = reflector.flushBeforeCompact();
    try {
      reflector.noteUserMessage();
      reflector.recordSignal({ origin: 'correction', text: '不保留的纠偏' });
      reflector.resetAfterConversationClear({ flush: false });
      messages = [];
      first.resolve('{}');
      await active;
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(complete).toHaveBeenCalledTimes(1);
      expect(store.readState().lastReflectedMessageId).toBeNull();
      expect(store.readState().pendingSignals).toEqual([]);
    } finally {
      first.resolve('{}');
      reflector.dispose();
    }
  });

  it('后台整理失败只记录失败状态，不影响新对话或现有长期记忆', async () => {
    const complete = vi.fn().mockRejectedValue(new Error('模型暂时不可用'));
    const reflector = makeReflector(complete);
    store.addRule('回答先给结论');
    messages.push({ id: 'old', senderId: 'user', text: '旧对话', createdAt: 1 });
    reflector.recordSignal({ origin: 'correction', text: '保留待处理纠偏' });
    try {
      expect(() => reflector.resetAfterConversationClear({ flush: true })).not.toThrow();
      messages = [];
      await vi.waitFor(() => expect(reflector.isReflecting()).toBe(false));
      expect(store.readState().recentRuns[0]?.status).toBe('failed');
      expect(store.readState().lastReflectedMessageId).toBeNull();
      expect(store.readState().pendingSignals).toHaveLength(1);
      expect(store.listRules()).toEqual(['回答先给结论']);
    } finally {
      reflector.dispose();
    }
  });

  it('旧对话后台整理完成后，新对话的空闲整理计时仍然生效', async () => {
    vi.useFakeTimers();
    const response = Promise.withResolvers<string>();
    const complete = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValue('{}');
    const reflector = makeReflector(complete);
    try {
      messages.push({
        id: 'old',
        senderId: 'user',
        text: '旧对话',
        createdAt: 1,
      });
      reflector.resetAfterConversationClear({ flush: true });
      messages = [{ id: 'new', senderId: 'user', text: '新对话', createdAt: 2 }];
      reflector.noteUserMessage();
      await vi.advanceTimersByTimeAsync(0);
      expect(complete).toHaveBeenCalledTimes(1);
      response.resolve('{}');
      await vi.advanceTimersByTimeAsync(0);
      expect(store.readState().lastReflectedMessageId).toBeNull();
      await vi.advanceTimersByTimeAsync(110);
      expect(complete).toHaveBeenCalledTimes(2);
      expect(complete.mock.calls[1][0].userPrompt).toContain('新对话');
      expect(store.readState().lastReflectedMessageId).toBe('new');
    } finally {
      response.resolve('{}');
      reflector.dispose();
      vi.useRealTimers();
    }
  });

  it('按用户原话逐条更新记忆，并推进游标、消费信号和保存快照', async () => {
    messages.push(
      {
        id: 'm1',
        senderId: 'user',
        text: '我平时在 Windows + PowerShell 上用 pnpm 开发，以后所有回复先给结论，不写客套废话',
        createdAt: 1,
      },
      { id: 'm2', senderId: 'router', text: '明白，已记住你的开发环境。', createdAt: 2 },
    );

    const reflector = new MemoryReflector({
      store,
      readMessagesSince: (afterId) => {
        if (!afterId) return messages;
        const idx = messages.findIndex((m) => m.id === afterId);
        return idx >= 0 ? messages.slice(idx + 1) : messages;
      },
      complete: async ({ userPrompt }) => {
        // Prompt includes existing files + signals + incremental messages
        expect(userPrompt).toContain('现有 USER.md');
        expect(userPrompt).toContain('用户退回返工');
        return JSON.stringify({
          userUpdates: [
            {
              section: '工作与本地环境',
              text: 'Windows + PowerShell 环境，包管理器使用 pnpm',
              evidence: '在 Windows + PowerShell 上用 pnpm 开发',
            },
          ],
          ruleUpdates: [
            { text: '所有回复先给结论，不写客套废话', evidence: '以后所有回复先给结论，不写客套废话' },
          ],
          playbookUpserts: [
            {
              section: '数据可视化',
              entry: '避免：图表遗漏坐标轴单位 → 正确做法：所有图表必须在轴标题标注单位',
            },
          ],
          topicUpdates: [
            {
              slug: 'opc-workbench',
              title: 'OPC 工作台',
              content: '- 使用 Electron + React 19 + Markdown-First 记忆体系',
              mode: 'append',
            },
          ],
          dailyNote: '确定了基于本地 Markdown 的全新记忆工作台方案',
        });
      },
    });

    reflector.recordSignal({
      origin: 'rework',
      text: '图表要标上单位，以后都一样',
      threadId: 'th-1',
    });

    const run = await reflector.reflectNow();
    expect(run.status).toBe('done');
    expect(run.changedFiles).toContain('USER.md');
    expect(run.changedFiles).toContain('RULES.md');
    expect(run.changedFiles).toContain('PLAYBOOK.md');
    expect(run.changedFiles).toContain('topics/opc-workbench.md');

    expect(store.readDoc('USER.md').content).toContain('Windows + PowerShell 环境');
    expect(store.listRules()).toEqual(['所有回复先给结论，不写客套废话']);
    expect(store.readDoc('PLAYBOOK.md').content).toContain('数据可视化');
    expect(store.readState().lastReflectedMessageId).toBe('m2');
    expect(store.readState().pendingSignals).toHaveLength(0);
    expect(store.listSnapshots().length).toBeGreaterThanOrEqual(3);

    // Second manual run with no new messages or signals skips gracefully
    const skipped = await reflector.reflectNow();
    expect(skipped.status).toBe('skipped');
    reflector.dispose();
  });

  it('triggers debounced reflection automatically on failure/recovery signals and batch messages', async () => {
    vi.useFakeTimers();
    try {
      const complete = vi.fn(async () =>
        JSON.stringify({
          playbookUpserts: [
            { section: '端口检查', entry: '避免：未检查端口占用直接起服 → 正确做法：先清理残留进程' },
          ],
        }),
      );

      const reflector = new MemoryReflector({
        store,
        signalDebounceMs: 100,
        messageBatchThreshold: 3,
        idleMs: 500,
        readMessagesSince: () => messages,
        complete,
      });

      reflector.recordSignal({
        origin: 'task_recovery',
        text: '任务重试后通过：首次 EADDRINUSE 端口占用',
      });
      await vi.advanceTimersByTimeAsync(120);

      expect(complete).toHaveBeenCalledTimes(1);
      expect(store.readDoc('PLAYBOOK.md').content).toContain('端口检查');

      // 3rd user message hits batch threshold
      messages.push({ id: 'm10', senderId: 'user', text: '消息', createdAt: 10 });
      reflector.noteUserMessage();
      reflector.noteUserMessage();
      reflector.noteUserMessage();
      await vi.advanceTimersByTimeAsync(10);

      expect(complete).toHaveBeenCalledTimes(2);
      reflector.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('parses fenced JSON defensively and ignores malformed output', () => {
    const parsed = parseReflectionPatch(
      '这里有一些思考...\n```json\n{"ruleUpdates": [{"text":"测试规则","evidence":"以后测试规则"}], "playbookRemove": ["旧坑"], "playbookReplace": [{"section": "测试", "old": ["a", "b"], "next": "避免：旧错误 → 正确做法：合并"}]}\n```',
    );
    expect(parsed.ruleUpdates).toEqual([{ text: '测试规则', evidence: '以后测试规则' }]);
    expect(parsed.playbookRemove).toEqual(['旧坑']);
    expect(parsed.playbookReplace).toHaveLength(1);
    expect(parseReflectionPatch('not json at all')).toEqual({});
  });

  it('injects only top-12 relevant PLAYBOOK entries into incremental prompt and supports playbookReplace/remove', async () => {
    const index = new MemorySearchIndex(store);
    for (let i = 1; i <= 30; i += 1) {
      store.upsertPlaybookEntry(
        `领域${i}`,
        `避免：领域 ${i} 的 unique_err_${i} 问题 → 正确做法：使用 unique_fix_${i}`,
      );
    }

    messages.push({
      id: 'm-focus',
      senderId: 'user',
      text: '今天又遇到 unique_err_15 了，旧办法已经过时，应该改用全新方案',
      createdAt: Date.UTC(2026, 11, 14),
    });

    let capturedIncrementalPrompt = '';
    const reflector = new MemoryReflector({
      store,
      index,
      readMessagesSince: () => messages,
      complete: async ({ userPrompt }) => {
        if (!capturedIncrementalPrompt) {
          capturedIncrementalPrompt = userPrompt;
          return JSON.stringify({
            playbookReplace: [
              {
                section: '领域15',
                old: 'unique_err_15',
                next: '避免：领域 15 的 unique_err_15 问题 → 正确做法：升级使用 v2_fix_15',
              },
            ],
            playbookRemove: ['unique_err_1'],
          });
        }
        return '{}';
      },
    });

    const run = await reflector.reflectNow();
    expect(run.status).toBe('done');
    expect(capturedIncrementalPrompt).toContain('unique_err_15');
    // Prompt is bounded to top-12 relevant entries rather than dumping all 30
    const shownCount = (capturedIncrementalPrompt.match(/unique_err_\d+/g) ?? []).length;
    expect(shownCount).toBeLessThanOrEqual(14);
    expect(store.readDoc('PLAYBOOK.md').content).toContain('v2_fix_15');
    expect(store.readDoc('PLAYBOOK.md').content).not.toContain('unique_err_1 ');
    reflector.dispose();
  });

  it('runs single-flight housekeeping: expires 30d 近期关注, archives 30d daily & 90d dormant topics, enforces 60 PLAYBOOK cap even offline', async () => {
    const now = new Date(2026, 11, 14, 12, 0).getTime();

    // Seed USER.md: old identity (180d - must NEVER expire) + old focus (40d - must expire) + fresh focus (5d - must stay)
    store.updateUserSection('身份与角色', ['独立开发者'], { mode: 'replace', now: now - 180 * DAY_MS });
    store.updateUserSection('近期关注', ['40天前已完成的旧任务'], { mode: 'replace', now: now - 40 * DAY_MS });
    store.updateUserSection('近期关注', ['正在优化记忆系统'], { mode: 'append', now: now - 5 * DAY_MS });

    // Seed daily notes: one 45d old (archive) + one 2d old (stay)
    store.appendDailyNote('45天前日志内容', new Date(now - 45 * DAY_MS));
    store.appendDailyNote('2天前日志内容', new Date(now - 2 * DAY_MS));

    // Seed dormant topic (100d old, 0 hits -> archive) + active topic (3d old -> stay)
    store.upsertTopicDoc('dormant-proj', '沉睡项目', '- 旧资料');
    const dormantFull = path.join(rootDir, 'topics', 'dormant-proj.md');
    fs.utimesSync(dormantFull, new Date(now - 100 * DAY_MS), new Date(now - 100 * DAY_MS));
    const st = store.readState();
    st.entryMeta['doc::topics/dormant-proj.md'] = {
      createdAt: now - 100 * DAY_MS,
      lastTouchedAt: now - 100 * DAY_MS,
      hits: 0,
    };
    store.writeState(st);

    store.upsertTopicDoc('active-proj', '活跃项目', '- 正在推进');

    // Seed 65 PLAYBOOK entries with varying timestamps so cap enforcement archives the 5 coldest
    for (let i = 1; i <= 65; i += 1) {
      store.upsertPlaybookEntry(
        `分类${i}`,
        `避免：条目 ${i} 发生异常 err_cap_${i} → 正确做法：使用修复方法 fix_cap_${i}`,
        'seed',
        now - (66 - i) * DAY_MS,
      );
    }
    expect(store.countPlaybookEntries()).toBe(65);

    // Simulate LLM unavailable to verify deterministic fallback still guarantees all bounds
    const reflector = new MemoryReflector({
      store,
      now: () => now,
      readMessagesSince: () => [],
      complete: async () => {
        throw new Error('未配置默认 LLM 模型');
      },
    });

    const run = await reflector.runHousekeepingIfDue();
    expect(run.status).toBe('done');

    // USER.md: identity kept, fresh focus kept, expired focus archived
    const userContent = store.readDoc('USER.md').content;
    expect(userContent).toContain('独立开发者');
    expect(userContent).toContain('正在优化记忆系统');
    expect(userContent).not.toContain('40天前已完成的旧任务');
    expect(store.readDoc('archive/USER-expired.md').content).toContain('40天前已完成的旧任务');

    // daily/: old note moved losslessly to archive/daily/, fresh note stays
    const docs = store.listDocs({ includeArchive: true }).map((d) => d.relPath);
    expect(docs.some((p) => p.startsWith('archive/daily/'))).toBe(true);
    expect(docs.filter((p) => p.startsWith('daily/'))).toHaveLength(1);

    // topics/: dormant moved to archive/topics/, active stays
    expect(docs).toContain('archive/topics/dormant-proj.md');
    expect(docs).toContain('topics/active-proj.md');

    // PLAYBOOK.md: capped at MAX_PLAYBOOK_ENTRIES (60) and overflow saved in archive/PLAYBOOK.md
    expect(store.countPlaybookEntries()).toBeLessThanOrEqual(MAX_PLAYBOOK_ENTRIES);
    expect(store.readDoc('archive/PLAYBOOK.md').content).toContain('err_cap_1');

    reflector.dispose();
  });

  it('compacts oversized topic once and skips re-compaction until +1500 char growth', async () => {
    const now = Date.UTC(2026, 11, 14);
    const longBody = Array.from(
      { length: 160 },
      (_, i) => `- 架构记录第 ${i} 条：包含足够详细的配置说明与决策上下文。`,
    ).join('\n');
    store.upsertTopicDoc('big-arch', '大专题', longBody);

    const complete = vi.fn(async () => '# 大专题\n\n- 合并整理后的核心架构结论，包含精确路径与命令说明（已去除重复追加项），确保关键细节不丢失。'.repeat(4));
    const reflector = new MemoryReflector({
      store,
      now: () => now,
      readMessagesSince: () => [],
      complete,
    });

    await reflector.reflectNow();
    expect(complete).toHaveBeenCalledTimes(1);

    // Append a small amount (< 1500 chars) and force manual reflect -> should NOT re-compact
    store.upsertTopicDoc('big-arch', '大专题', '- 补充一条简短说明', { mode: 'append' });
    await reflector.reflectNow();
    expect(complete).toHaveBeenCalledTimes(1);

    reflector.dispose();
  });

  it('parses ID-addressed playbook audit JSON including numeric and #prefixed string IDs', () => {
    const parsed = parsePlaybookAuditPatch(
      '```json\n{"merges":[{"section":"构建","ids":[2,"#5",2,0,-1],"next":"合并条"}],"archiveIds":["#7",9,9],"removeIds":["12","bad"]}\n```',
    );
    expect(parsed).toEqual({
      merges: [{ section: '构建', ids: [2, 5], next: '合并条' }],
      archiveIds: [7, 9],
      removeIds: [12],
    });
  });

  it('reduces a 59-entry PLAYBOOK via ID-addressed 4D audit instead of pinning at 60/60', async () => {
    const now = Date.UTC(2026, 11, 16, 12, 0);
    const index = new MemorySearchIndex(store);
    store.addRule('回答必须使用简体中文并先给结论', { reason: 'seed' });

    for (let i = 1; i <= 59; i += 1) {
      store.upsertPlaybookEntry(
        `场景${Math.ceil(i / 10)}`,
        `避免：问题 item_err_${i} 引发失败 → 正确做法：使用方案 item_fix_${i}`,
        'seed',
        now - i * DAY_MS,
      );
    }
    expect(store.countPlaybookEntries()).toBe(59);

    messages.push(
      { id: 'm-new-1', senderId: 'user', text: '今天遇到两个新坑：new_err_a 和 new_err_b', createdAt: now },
    );

    let auditPrompt = '';
    const reflector = new MemoryReflector({
      store,
      index,
      now: () => now,
      readMessagesSince: () => messages,
      complete: async ({ systemPrompt, userPrompt }) => {
        if (systemPrompt.includes('四维质量审计')) {
          auditPrompt = userPrompt;
          return JSON.stringify({
            merges: [
              {
                section: '场景1',
                ids: [1, 2],
                next: '避免：item_err_1 与 item_err_2 合并根因 → 正确做法：统一采用 merged_fix_1_2',
              },
              {
                section: '场景2',
                ids: [11, 12, 13],
                next: '避免：item_err_11..13 合并根因 → 正确做法：统一采用 merged_fix_11_13',
              },
            ],
            archiveIds: [20, 21, 22, 23, 24, 25],
            removeIds: [30, 31, 32, 33],
          });
        }
        return JSON.stringify({
          playbookUpserts: [
            { section: '新场景', entry: '避免：触发 new_err_a 报错 → 正确做法：改用 new_fix_a' },
            { section: '新场景', entry: '避免：触发 new_err_b 报错 → 正确做法：改用 new_fix_b' },
          ],
        });
      },
    });

    const run = await reflector.reflectNow();
    expect(run.status).toBe('done');
    // Prompt includes RULES.md context and #1..#61 numbered list
    expect(auditPrompt).toContain('回答必须使用简体中文并先给结论');
    expect(auditPrompt).toContain('#1 [');
    expect(auditPrompt).toContain('#61 [');

    // 59 + 2 added = 61; merged (2->1: -1, 3->1: -2), archived 6 (-6), removed 4 (-4) => 48 entries!
    expect(store.countPlaybookEntries()).toBe(48);
    expect(run.changedFiles).toContain('PLAYBOOK.md');
    expect(run.changedFiles).toContain('archive/PLAYBOOK.md');
    expect(run.summary).toContain('避坑 61 → 48 条：合并 2 组、归档 6 条过时/一次性、清理 4 条冗余');

    // Archived entries remain searchable when includeArchive is enabled.
    const hits = index.search('item_err_20', { includeArchive: true });
    expect(hits.some((h) => h.relPath === 'archive/PLAYBOOK.md')).toBe(true);
    reflector.dispose();
  });

  it('audits PLAYBOOK on manual reflectNow when >= 10 entries, but skips auto housekeeping below soft threshold (40)', async () => {
    const now = Date.UTC(2026, 11, 16, 12, 0);
    for (let i = 1; i <= 12; i += 1) {
      store.upsertPlaybookEntry(
        '执行经验',
        `避免：低频条目 manual_err_${i} → 正确做法：改用 manual_fix_${i}`,
        'seed',
        now - i * DAY_MS,
      );
    }

    const complete = vi.fn(async () =>
      JSON.stringify({
        archiveIds: [1, 2],
        removeIds: [3],
      }),
    );

    const reflector = new MemoryReflector({
      store,
      now: () => now,
      readMessagesSince: () => [],
      complete,
    });

    // Background housekeeping at 12 entries (< 40) should NOT call LLM
    await reflector.runHousekeepingIfDue();
    expect(complete).toHaveBeenCalledTimes(0);
    expect(store.countPlaybookEntries()).toBe(12);

    // Manual "立即整理记忆" at 12 entries (>= 10) SHOULD run 4D audit and reduce 12 -> 9
    const manualRun = await reflector.reflectNow();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(manualRun.status).toBe('done');
    expect(store.countPlaybookEntries()).toBe(9);
    expect(manualRun.summary).toContain('避坑 12 → 9 条：归档 2 条过时/一次性、清理 1 条冗余');
    reflector.dispose();
  });
});
