import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  applyWorkerProgressToThreads,
  type ActiveThreadProgress,
} from '@opc/shared/buddyActions';
import type {
  ChatAttachmentRef,
  CompanyProfile,
  Message,
  MessageQuoteMeta,
  WorkTask,
  WorkerProgressEvent,
} from '@opc/shared/domain';
import { mergeMessageReactionUpdate } from '@opc/shared/reactions';
import { normalizeMessageQuoteMeta } from '@opc/shared/quotes';
import type { ChatMessageUpdate, SetMessageReactionResult } from '@opc/shared/ipc';
import type { ResolvedTheme } from '@opc/shared/themePresets';
import type { ChatMessagePage, ChatSnapshot } from '@opc/shared/ipc';
import {
  applyChatDelta,
  type ChatDeltaPayload,
  type ChatSnapshotSyncResponse,
} from '@opc/remote-protocol';
import {
  loadMobilePrefs,
  loadPairedHost,
  saveMobilePrefs,
  type MobilePrefs,
} from '../transport/endpointManager';
import { RemoteOpcBridge, type ConnectionSnapshot } from '../transport/remoteOpcBridge';
import {
  cancelAndroidApkDownload,
  canInstallAndroidPackages,
  downloadAndInstallAndroidApk,
  getMobileAppVersionInfo,
  installDownloadedAndroidApk,
  isAndroidNative,
  notifyMobileAlert,
  openExternalUrl,
  setAndroidKeepAlive,
  setHapticsPreference,
  subscribeAndroidKeyboard,
  subscribeAndroidLifecycle,
  subscribeApkDownloadProgress,
} from '../native/androidBridge';
import { invalidateHttpMediaUrls } from '../shared/mediaUrlCache';
import { isSameCompanyProfile, needsHostDataRefresh, reusableChatRevision } from './connectionSyncPolicy';
import { canRetryUnconfirmedSend, type SendAttempt } from './outboxRetryPolicy';
import {
  clearCachedChatSnapshot,
  loadCachedChatSnapshot,
  saveCachedChatSnapshot,
} from '../shared/chatSnapshotCache';
import {
  checkMobileUpdate,
  loadDismissedMobileUpdateVersion,
  loadLastMobileUpdateCheckAt,
  resolveMobileUpdateDownloadUrl,
  saveDismissedMobileUpdateVersion,
  saveLastMobileUpdateCheckAt,
  shouldAutoCheckMobileUpdate,
  type MobileUpdateCheckResult,
} from '../shared/mobileUpdates';
import { applyMobileAppearance } from '../styles/mobileAppearance';
import { ensureMobileFontLoaded } from '../styles/mobileFontLoader';
import { BuddyAvatarProvider } from './BuddyAvatarContext';

export interface IncomingSharePayload {
  text?: string;
  url?: string;
  fileName?: string;
  mimeType?: string;
  dataBase64?: string;
}

export interface PendingOutboxItem {
  clientMessageId: string;
  hostId: string;
  sent?: SendAttempt;
  conversationId?: string;
  text: string;
  attachments?: ChatAttachmentRef[];
  quoteMeta?: MessageQuoteMeta;
  createdAt: number;
  status: 'queued' | 'sending' | 'failed';
  error?: string;
}

export type MobileUpdatePhase =
  | 'idle'
  | 'preparing'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'permission_required'
  | 'error';

export interface MobileUpdateState {
  appVersion: string;
  checking: boolean;
  result: MobileUpdateCheckResult | null;
  phase: MobileUpdatePhase;
  percent: number | null;
  receivedBytes: number;
  totalBytes: number;
  notice: string | null;
  fallbackUrl: string | null;
  pendingFilePath: string | null;
  dismissedVersion: string | null;
}

interface RemoteContextValue {
  bridge: RemoteOpcBridge;
  connection: ConnectionSnapshot;
  chatSnapshot: ChatSnapshot | null;
  companyProfile: CompanyProfile | null;
  assistantDisplayName: string;
  tasks: WorkTask[];
  progress: WorkerProgressEvent | null;
  activeThreads: Readonly<Record<string, ActiveThreadProgress>>;
  prefs: MobilePrefs;
  resolvedTheme: ResolvedTheme;
  keyboardOpen: boolean;
  pendingShare: IncomingSharePayload | null;
  outbox: PendingOutboxItem[];
  mobileUpdate: MobileUpdateState;
  checkForAppUpdate: (options?: {
    silent?: boolean;
  }) => Promise<MobileUpdateCheckResult | null>;
  startAppUpdateInstall: () => Promise<void>;
  retryPendingApkInstall: () => Promise<void>;
  cancelAppUpdateDownload: () => Promise<void>;
  openAppUpdateInBrowser: () => Promise<void>;
  dismissUpdateBanner: (version: string) => void;
  enqueueOutgoingMessage: (input: {
    conversationId?: string;
    text: string;
    attachments?: ChatAttachmentRef[];
    quoteMeta?: MessageQuoteMeta;
  }) => Promise<boolean>;
  toggleReaction: (conversationId: string, messageId: string, emoji: string) => Promise<boolean>;
  retryOutboxItem: (clientMessageId: string) => void;
  cancelOutboxItem: (clientMessageId: string) => void;
  consumePendingShare: () => void;
  updatePrefs: (patch: Partial<MobilePrefs>) => void;
  refreshChat: (options?: { forceFull?: boolean }) => Promise<void>;
  loadOlderMessages: (conversationId: string) => Promise<number>;
  loadingOlder: boolean;
  refreshTasks: () => Promise<void>;
  signalBuddyTyping: () => void;
  signalBuddySent: () => void;
}

const OUTBOX_STORAGE_KEY = 'buddy.mobile.chat_outbox.v1';
const MAX_OUTBOX_ITEMS = 20;
const OUTBOX_MAX_AGE_MS = 24 * 60 * 60_000;

function createClientMessageId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `cmsg-${globalThis.crypto.randomUUID()}`;
  }
  return `cmsg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadPersistedOutbox(): PendingOutboxItem[] {
  try {
    const hostId = loadPairedHost()?.hostId;
    const raw = globalThis.localStorage?.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - OUTBOX_MAX_AGE_MS;
    return parsed
      .filter(
        (item): item is PendingOutboxItem =>
          Boolean(item) &&
          typeof item.clientMessageId === 'string' &&
          typeof item.text === 'string' &&
          typeof item.createdAt === 'number' &&
          item.createdAt >= cutoff,
      )
      .slice(-MAX_OUTBOX_ITEMS)
      .map((item) => ({
        ...item,
        hostId: item.hostId || hostId || '',
        quoteMeta: normalizeMessageQuoteMeta(item.quoteMeta),
        status: item.status === 'failed' ? 'failed' : 'queued',
      }));
  } catch {
    return [];
  }
}

export function persistOutbox(items: readonly PendingOutboxItem[]): void {
  try {
    // Persist text-only queued items across app restarts (binary attachment refs are session-bound).
    const serializable = items
      .filter((item) => !item.attachments || item.attachments.length === 0)
      .slice(-MAX_OUTBOX_ITEMS)
      .map((item) => ({
        clientMessageId: item.clientMessageId,
        hostId: item.hostId,
        ...(item.sent ? { sent: item.sent } : {}),
        ...(item.conversationId ? { conversationId: item.conversationId } : {}),
        text: item.text,
        quoteMeta: normalizeMessageQuoteMeta(item.quoteMeta),
        createdAt: item.createdAt,
        status: item.status === 'failed' ? 'failed' : 'queued',
        ...(item.error ? { error: item.error } : {}),
      }));
    if (serializable.length === 0) {
      globalThis.localStorage?.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(serializable));
    }
  } catch {
    // Ignore storage quota errors.
  }
}

function isTransientSendError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /尚未连接|已中断|已断开|超时|休眠|恢复|network|socket/i.test(msg);
}

const RemoteContext = createContext<RemoteContextValue | null>(null);
const BuddyListeningContext = createContext(false);
const OUTBOX_SESSION_STARTED_AT = Date.now();

export function RemoteProvider({ children }: { children: ReactNode }) {
  const bridge = useMemo(() => new RemoteOpcBridge(), []);
  const [connection, setConnection] = useState<ConnectionSnapshot>(() => bridge.getState());
  const [chatSnapshot, setChatSnapshot] = useState<ChatSnapshot | null>(null);
  const [hostProfile, setHostProfile] = useState<{ hostId: string; profile: CompanyProfile } | null>(null);
  const [tasks, setTasks] = useState<WorkTask[]>([]);
  const [progress, setProgress] = useState<WorkerProgressEvent | null>(null);
  const [activeThreads, setActiveThreads] = useState<Record<string, ActiveThreadProgress>>({});
  const [prefs, setPrefs] = useState<MobilePrefs>(() => loadMobilePrefs());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyMobileAppearance(loadMobilePrefs()),
  );
  const [buddyListening, setBuddyListening] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pendingShare, setPendingShare] = useState<IncomingSharePayload | null>(null);
  const [outbox, setOutbox] = useState<PendingOutboxItem[]>(() => loadPersistedOutbox());
  const [mobileUpdate, setMobileUpdate] = useState<MobileUpdateState>(() => ({
    appVersion: '0.1.0',
    checking: false,
    result: null,
    phase: 'idle',
    percent: null,
    receivedBytes: 0,
    totalBytes: 0,
    notice: null,
    fallbackUrl: null,
    pendingFilePath: null,
    dismissedVersion: loadDismissedMobileUpdateVersion(),
  }));

  const mobileUpdateRef = useRef<MobileUpdateState>(mobileUpdate);
  mobileUpdateRef.current = mobileUpdate;
  const appVersionReadyRef = useRef(false);
  const autoCheckedThisSessionRef = useRef(false);
  const checkingUpdateRef = useRef(false);
  const installingUpdateRef = useRef(false);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const hostProfileRef = useRef(hostProfile);
  hostProfileRef.current = hostProfile;
  const chatSnapshotRef = useRef<ChatSnapshot | null>(null);
  const serverSnapshotRef = useRef<ChatSnapshot | null>(null);
  const chatRevRef = useRef<number>(0);
  const chatHydratedRef = useRef(false);
  const outboxRef = useRef<PendingOutboxItem[]>(outbox);
  const flushingOutboxRef = useRef(false);
  const outboxRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outboxFailuresRef = useRef(0);
  const appActiveRef = useRef(true);
  const syncingChatRef = useRef<{ hostId: string; connectionEpoch: number; forceAfter: boolean; pendingRev: number } | null>(null);
  const cachedChatReadRef = useRef<Promise<void> | null>(null);
  const revisionEpochRef = useRef<string | undefined>(undefined);
  const lastSyncedHostIdRef = useRef<string | null>(null);
  const prevHttpBaseRef = useRef<string | null>(null);

  const baseViewportHeightRef = useRef(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const listenTimerRef = useRef<number | null>(null);
  const profileRequestRef = useRef(0);
  const prependedMessagesRef = useRef<Map<string, Message[]>>(new Map());
  const exhaustedOlderRef = useRef<Set<string>>(new Set());

  const updateOutboxState = useCallback(
    (updater: (prev: PendingOutboxItem[]) => PendingOutboxItem[]) => {
      const next = updater(outboxRef.current);
      outboxRef.current = next;
      persistOutbox(next);
      setOutbox(next);
    },
    [],
  );

  const maybeNotifyBackgroundMessage = useCallback(
    (prev: ChatSnapshot | null, merged: ChatSnapshot) => {
      if (
        !prev ||
        typeof document === 'undefined' ||
        document.visibilityState === 'visible' ||
        !prefsRef.current.notificationsEnabled
      ) {
        return;
      }
      const prevCount = prev.conversations.reduce((n, c) => n + c.messages.length, 0);
      const nextCount = merged.conversations.reduce((n, c) => n + c.messages.length, 0);
      if (nextCount > prevCount) {
        const latestConv = merged.conversations[0];
        const latestMsg = latestConv?.messages[latestConv.messages.length - 1];
        const hasApproval = Boolean(
          latestMsg?.content?.some(
            (b) => (b.type === 'approval' || b.type === 'workflow') && b.state === 'pending',
          ),
        );
        if (!prefsRef.current.notifyApprovalsOnly || hasApproval) {
          void notifyMobileAlert({
            title: hasApproval ? 'Buddy 需要你确认' : 'Buddy 发来新回复',
            body: latestMsg?.text || '点击查看最新进展',
            urgent: hasApproval,
          });
        }
      }
    },
    [],
  );

  const applySnapshot = useCallback(
    (rawSnap: ChatSnapshot) => {
      serverSnapshotRef.current = rawSnap;
      const mergeConv = (snap: ChatSnapshot): ChatSnapshot => {
        let changed = false;
        const conversations = snap.conversations.map((conv) => {
          const extra = prependedMessagesRef.current.get(conv.id);
          if (!extra || extra.length === 0) return conv;
          // If the conversation was cleared on desktop, drop stale prepended history too.
          if (conv.messages.length === 0) {
            prependedMessagesRef.current.delete(conv.id);
            exhaustedOlderRef.current.delete(conv.id);
            return conv;
          }
          changed = true;
          const existingIds = new Set(conv.messages.map((m) => m.id));
          const older = extra.filter((m) => !existingIds.has(m.id));
          return { ...conv, messages: [...older, ...conv.messages] };
        });
        const hasOlder = { ...snap.hasOlderMessagesByConversation };
        for (const convId of exhaustedOlderRef.current) {
          if (convId in hasOlder) hasOlder[convId] = false;
        }
        return changed || exhaustedOlderRef.current.size > 0
          ? { ...snap, conversations, hasOlderMessagesByConversation: hasOlder }
          : snap;
      };

      const previous = new Map(
        chatSnapshotRef.current?.conversations.map((conversation) => [
          conversation.id,
          new Map(conversation.messages.map((message) => [message.id, message])),
        ]),
      );
      const baseMerged = mergeConv(rawSnap);
      const merged = {
        ...baseMerged,
        conversations: baseMerged.conversations.map((conversation) => ({
          ...conversation,
          messages: conversation.messages.map((message) => {
            const before = previous.get(conversation.id)?.get(message.id);
            return before && (before.reactionVersion ?? 0) > (message.reactionVersion ?? 0)
              ? mergeMessageReactionUpdate(message, before)
              : message;
          }),
        })),
      };
      maybeNotifyBackgroundMessage(chatSnapshotRef.current, merged);
      chatSnapshotRef.current = merged;
      setChatSnapshot(merged);
    },
    [maybeNotifyBackgroundMessage],
  );

  const applyReactionUpdates = useCallback(
    (conversationId: string, messages: readonly Message[]) => {
      const updates = new Map(messages.map((message) => [message.id, message]));
      const merge = (current: Message[]) =>
        current.map((message) => {
          const update = updates.get(message.id);
          return update ? mergeMessageReactionUpdate(message, update) : message;
        });
      const older = prependedMessagesRef.current.get(conversationId);
      if (older) prependedMessagesRef.current.set(conversationId, merge(older));
      const base = serverSnapshotRef.current;
      if (base)
        applySnapshot({
          ...base,
          conversations: base.conversations.map((conversation) =>
            conversation.id === conversationId
              ? { ...conversation, messages: merge(conversation.messages) }
              : conversation,
          ),
        });
    },
    [applySnapshot],
  );

  const refreshHistoryReactions = useCallback(async () => {
    const state = bridge.getState();
    if (
      state.phase !== 'connected' ||
      !state.capabilities?.messageReactions ||
      state.host?.hostId !== lastSyncedHostIdRef.current
    )
      return;
    for (const [conversationId, messages] of prependedMessagesRef.current) {
      for (let i = 0; i < messages.length; i += 200) {
        const updates = await bridge.call<Message[]>(
          'chat.getMessages',
          {
            conversationId,
            messageIds: messages.slice(i, i + 200).map((message) => message.id),
          },
          { connectionEpoch: state.connectionEpoch },
        );
        if (
          bridge.getState().connectionEpoch !== state.connectionEpoch ||
          bridge.getState().host?.hostId !== state.host?.hostId
        )
          return;
        applyReactionUpdates(conversationId, updates);
      }
    }
  }, [applyReactionUpdates, bridge]);

  const pendingReactions = useRef(new Set<string>());
  const toggleReaction = useCallback(
    async (conversationId: string, messageId: string, emoji: string): Promise<boolean> => {
      const state = bridge.getState();
      if (state.phase !== 'connected' || state.networkOffline)
        throw new Error('连接恢复后才能添加表情回应');
      if (!state.capabilities?.messageReactions) throw new Error('请先更新服务器以使用表情回应');
      const key = conversationId + '/' + messageId;
      if (pendingReactions.current.has(key)) return true;
      const message = chatSnapshotRef.current?.conversations
        .find((conversation) => conversation.id === conversationId)
        ?.messages.find((item) => item.id === messageId);
      if (!message) throw new Error('找不到目标消息');
      const active = !message.reactions?.some(
        (reaction) => reaction.actor === 'user' && reaction.emoji === emoji,
      );
      pendingReactions.current.add(key);
      try {
        const result = await bridge.call<SetMessageReactionResult>(
          'chat.setReaction',
          { conversationId, messageId, emoji, active },
          { timeoutMs: 12_000, connectionEpoch: state.connectionEpoch },
        );
        if (bridge.getState().host?.hostId !== state.host?.hostId) return false;
        if (!result.ok) throw new Error(result.reason);
        applyReactionUpdates(conversationId, [result.message]);
        return true;
      } finally {
        pendingReactions.current.delete(key);
      }
    },
    [applyReactionUpdates, bridge],
  );

  const retainPagedHistory = useCallback((snapshot: ChatSnapshot, patch?: ChatDeltaPayload<Message>['conversation']) => {
    if (!patch || !patch.trimmedHeadCount) return;
    const older = prependedMessagesRef.current.get(patch.conversationId);
    if (!older?.length) return;
    const head = snapshot.conversations.find((conv) => conv.id === patch.conversationId)?.messages;
    if (!head) return;
    const seen = new Set(older.map((message) => message.id));
    const trimmed = head.slice(0, patch.trimmedHeadCount).filter((message) => !seen.has(message.id));
    prependedMessagesRef.current.set(patch.conversationId, [...older, ...trimmed]);
  }, []);

  const syncChatFromHost = useCallback(
    async function sync(options: { forceFull?: boolean; noticedRev?: number } = {}) {
      const state = bridge.getState();
      if (state.phase !== 'connected' || state.networkOffline || !state.host) return;
      const hostId = state.host.hostId;
      if (syncingChatRef.current?.hostId === hostId && syncingChatRef.current.connectionEpoch === state.connectionEpoch) {
        if (options.forceFull) syncingChatRef.current.forceAfter = true;
        syncingChatRef.current.pendingRev = Math.max(syncingChatRef.current.pendingRev, options.noticedRev ?? 0);
        return;
      }
      const request = { hostId, connectionEpoch: state.connectionEpoch, forceAfter: false, pendingRev: 0 };
      syncingChatRef.current = request;
      const current = () => {
        const latest = bridge.getState();
        return (
          syncingChatRef.current === request &&
          latest.phase === 'connected' &&
          latest.host?.hostId === hostId &&
          latest.connectionEpoch === request.connectionEpoch
        );
      };
      const commit = (snap: ChatSnapshot, rev: number) => {
        chatRevRef.current = rev;
        revisionEpochRef.current = state.chatRevisionEpoch;
        chatHydratedRef.current = true;
        applySnapshot(snap);
      };
      try {
        if (cachedChatReadRef.current) await cachedChatReadRef.current;
        if (!current()) return;
        const supportsRev = Boolean(state.capabilities?.snapshotRevision);
        if (supportsRev) {
          const knownRev = options.forceFull || !serverSnapshotRef.current
            ? 0
            : reusableChatRevision({ cacheEpoch: revisionEpochRef.current, serverEpoch: state.chatRevisionEpoch, rev: chatRevRef.current });
          const res = await bridge.call<ChatSnapshotSyncResponse<ChatSnapshot, Message>>(
            'chat.getSnapshot',
            { knownRev },
            { timeoutMs: 20_000, connectionEpoch: state.connectionEpoch },
          );
          if (!current() || (chatHydratedRef.current && chatRevRef.current > res.rev)) return;
          if (res.mode === 'full') {
            commit(res.snapshot, res.rev);
            return;
          }
          if (knownRev > 0 && chatRevRef.current === knownRev && serverSnapshotRef.current) {
            let working: ChatSnapshot | null = serverSnapshotRef.current;
            let revision = knownRev;
            const trimmed: Array<{ snapshot: ChatSnapshot; patch: ChatDeltaPayload<Message>['conversation'] }> = [];
            for (const delta of res.mode === 'deltas' ? res.deltas : []) {
              if (!working || delta.baseRev !== revision) { working = null; break; }
              if (delta.conversation?.trimmedHeadCount) trimmed.push({ snapshot: working, patch: delta.conversation });
              working = applyChatDelta(working, delta);
              revision = delta.rev;
            }
            if (working && revision === res.rev) {
              for (const { snapshot, patch } of trimmed) retainPagedHistory(snapshot, patch);
              commit(working, res.rev);
              return;
            }
          } else if (chatHydratedRef.current && chatRevRef.current === res.rev) {
            return;
          }
          if (!options.forceFull) request.forceAfter = true;
          return;
        }

        // Legacy desktop host (no snapshotRevision capability).
        const snap = await bridge.call<ChatSnapshot>('chat.getSnapshot', undefined, {
          timeoutMs: 20_000,
          connectionEpoch: state.connectionEpoch,
        });
        if (current()) commit(snap, 0);
      } catch {
        // Best-effort sync; next delta/reconnect will reconcile.
      } finally {
        if (syncingChatRef.current === request) {
          const forceFull = request.forceAfter;
          const retry = current() && (forceFull || request.pendingRev > chatRevRef.current);
          syncingChatRef.current = null;
          if (retry) void sync({ forceFull });
        }
      }
    },
    [applySnapshot, bridge, retainPagedHistory],
  );

  const flushOutbox = useCallback(
    async function flush() {
      if (flushingOutboxRef.current || !appActiveRef.current) return;
      const start = bridge.getState();
      if (!start.host || start.phase !== 'connected' || start.networkOffline) return;
      const hostId = start.host.hostId;
      if (outboxRetryRef.current !== null) clearTimeout(outboxRetryRef.current);
      outboxRetryRef.current = null;
      flushingOutboxRef.current = true;
      let retry = false;
      try {
        while (
          appActiveRef.current &&
          bridge.getState().phase === 'connected' &&
          bridge.getState().host?.hostId === hostId
        ) {
          const nextItem = outboxRef.current.find(
            (item) => item.hostId === hostId && item.status === 'queued',
          );
          if (!nextItem) break;
          const session = bridge.getState();
          let sent = nextItem.sent;
          if (
            sent &&
            !canRetryUnconfirmedSend(
              sent,
              {
                idempotentSend: session.capabilities.idempotentSend,
                chatRevisionEpoch: session.chatRevisionEpoch,
              },
              Date.now(),
              OUTBOX_SESSION_STARTED_AT,
            )
          ) {
            updateOutboxState((prev) =>
              prev.map((item) =>
                item.clientMessageId === nextItem.clientMessageId
                  ? { ...item, status: 'failed', error: '未收到发送回执，请先检查聊天记录再重试' }
                  : item,
              ),
            );
            continue;
          }

          updateOutboxState((prev) =>
            prev.map((item) =>
              item.clientMessageId === nextItem.clientMessageId
                ? { ...item, status: 'sending', error: undefined }
                : item,
            ),
          );

          try {
            const conversationId =
              nextItem.conversationId ||
              (lastSyncedHostIdRef.current === hostId
                ? chatSnapshotRef.current?.conversations[0]?.id
                : undefined) ||
              (await bridge.call<string>('chat.ensureAssistant', undefined, {
                timeoutMs: 15_000,
                connectionEpoch: session.connectionEpoch,
              }));

            await bridge.call(
              'chat.sendMessage',
              {
                conversationId,
                text: nextItem.text,
                clientMessageId: nextItem.clientMessageId,
                ...(nextItem.quoteMeta ? { quoteMeta: nextItem.quoteMeta } : {}),
                ...(nextItem.attachments && nextItem.attachments.length > 0
                  ? { attachments: nextItem.attachments }
                  : {}),
              },
              {
                timeoutMs: 20_000,
                connectionEpoch: session.connectionEpoch,
                onDispatch: () => {
                  sent = {
                    at: sent?.at ?? Date.now(),
                    serverEpoch: session.chatRevisionEpoch,
                    attempts: (sent?.attempts ?? 0) + 1,
                  };
                  updateOutboxState((prev) =>
                    prev.map((item) =>
                      item.clientMessageId === nextItem.clientMessageId ? { ...item, sent } : item,
                    ),
                  );
                },
              },
            );
            outboxFailuresRef.current = 0;

            updateOutboxState((prev) =>
              prev.filter((item) => item.clientMessageId !== nextItem.clientMessageId),
            );
          } catch (err) {
            if (isTransientSendError(err) || bridge.getState().phase !== 'connected') {
              retry = true;
              // Re-queue for automatic idempotent retry once connection recovers.
              updateOutboxState((prev) =>
                prev.map((item) =>
                  item.clientMessageId === nextItem.clientMessageId
                    ? { ...item, status: 'queued', error: undefined }
                    : item,
                ),
              );
              break;
            }
            const message = err instanceof Error ? err.message : String(err);
            updateOutboxState((prev) =>
              prev.map((item) =>
                item.clientMessageId === nextItem.clientMessageId
                  ? { ...item, status: 'failed', error: message }
                  : item,
              ),
            );
          }
        }
      } finally {
        flushingOutboxRef.current = false;
        const latest = bridge.getState();
        const canFlush =
          appActiveRef.current && latest.phase === 'connected' && !latest.networkOffline;
        if (canFlush && (retry || latest.host?.hostId !== hostId)) {
          const delay =
            latest.connectionEpoch !== start.connectionEpoch
              ? 0
              : Math.min(8_000, 500 * 2 ** Math.min(4, outboxFailuresRef.current++));
          outboxRetryRef.current = setTimeout(() => {
            outboxRetryRef.current = null;
            void flush();
          }, delay);
        }
      }
    },
    [bridge, updateOutboxState],
  );

  const enqueueOutgoingMessage = useCallback(
    async (input: {
      conversationId?: string;
      text: string;
      attachments?: ChatAttachmentRef[];
      quoteMeta?: MessageQuoteMeta;
    }): Promise<boolean> => {
      const trimmed = input.text.trim();
      const attachments = input.attachments && input.attachments.length > 0 ? input.attachments : undefined;
      if (!trimmed && !attachments) return false;
      const state = bridge.getState();
      if (!state.host || state.phase === 'revoked' || state.phase === 'unpaired') {
        return false;
      }

      const item: PendingOutboxItem = {
        clientMessageId: createClientMessageId(),
        hostId: state.host.hostId,
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        text: trimmed,
        quoteMeta: normalizeMessageQuoteMeta(input.quoteMeta),
        ...(attachments ? { attachments } : {}),
        createdAt: Date.now(),
        status: 'queued',
      };

      updateOutboxState((prev) => [...prev, item].slice(-MAX_OUTBOX_ITEMS));

      if (state.phase === 'connected') {
        void flushOutbox();
      } else if (appActiveRef.current) {
        bridge.ensureConnection();
      }
      return true;
    },
    [bridge, flushOutbox, updateOutboxState],
  );

  const retryOutboxItem = useCallback(
    (clientMessageId: string) => {
      updateOutboxState((prev) =>
        prev.map((item) =>
          item.clientMessageId === clientMessageId
            ? { ...item, sent: undefined, status: 'queued', error: undefined }
            : item,
        ),
      );
      if (bridge.getState().phase === 'connected') {
        void flushOutbox();
      } else {
        void bridge.reconnectNow();
      }
    },
    [bridge, flushOutbox, updateOutboxState],
  );

  const cancelOutboxItem = useCallback(
    (clientMessageId: string) => {
      updateOutboxState((prev) => prev.filter((item) => item.clientMessageId !== clientMessageId));
    },
    [updateOutboxState],
  );

  // Apply theme, palette, font scale, haptics & load required bundled font lazily.
  useEffect(() => {
    setHapticsPreference(prefs.hapticsEnabled);
    setResolvedTheme(applyMobileAppearance(prefs));
    void ensureMobileFontLoaded(prefs.fontFamily);
  }, [prefs]);

  // Listen to OS color-scheme changes while following system preference (MWG dark-mode).
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = () => {
      setResolvedTheme(applyMobileAppearance(prefs, { prefersDark: mq.matches }));
    };
    mq.addEventListener('change', onSchemeChange);
    return () => mq.removeEventListener('change', onSchemeChange);
  }, [prefs]);

  // Keep storage sync across windows if opened in browser tabs.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'buddy.mobile.prefs.v1') {
        setPrefs(loadMobilePrefs());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const syncViewportKeyboard = useCallback(() => {
    if (typeof window === 'undefined') return;
    const vvHeight = window.visualViewport?.height ?? window.innerHeight;
    const liveHeight = Math.min(window.innerHeight, vvHeight);
    baseViewportHeightRef.current = Math.max(
      baseViewportHeightRef.current,
      window.innerHeight,
      vvHeight,
    );
    const shrunk = baseViewportHeightRef.current - liveHeight > 140;
    setKeyboardOpen(shrunk);
    if (!shrunk) {
      window.scrollTo(0, 0);
    }
  }, []);

  // Track mobile soft keyboard visibility (both window/visualViewport resize + native @capacitor/keyboard).
  useEffect(() => {
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportKeyboard, { passive: true });
    window.addEventListener('resize', syncViewportKeyboard, { passive: true });
    const unsubNative = subscribeAndroidKeyboard((open) => {
      setKeyboardOpen(open);
      if (!open) window.scrollTo(0, 0);
    });
    return () => {
      vv?.removeEventListener('resize', syncViewportKeyboard);
      window.removeEventListener('resize', syncViewportKeyboard);
      unsubNative();
    };
  }, [syncViewportKeyboard]);

  useEffect(() => {
    return () => {
      if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
    };
  }, []);

  const refreshCompanyProfile = useCallback(async () => {
    const { phase, host } = bridge.getState();
    if (phase !== 'connected' || !host) return;
    const request = ++profileRequestRef.current;
    const profile = await bridge
      .call<CompanyProfile>('company.get', undefined, { timeoutMs: 15_000, waitForConnectionMs: 3_000 })
      .catch(() => null);
    const current = bridge.getState();
    if (
      profile &&
      request === profileRequestRef.current &&
      current.phase === 'connected' &&
      current.host?.hostId === host.hostId
    ) {
      setHostProfile((prev) =>
        isSameCompanyProfile(prev, { hostId: host.hostId, profile }) ? prev : { hostId: host.hostId, profile },
      );
    }
  }, [bridge]);

  useEffect(() => {
    let reactionEpoch = bridge.getState().connectionEpoch;
    const unsubState = bridge.subscribeState((next) => {
      if (next.phase === 'connected' && next.connectionEpoch !== reactionEpoch) {
        reactionEpoch = next.connectionEpoch;
        void refreshHistoryReactions().catch(() => {});
      }
      setConnection(next);
      // Invalidate private LAN HTTP signed media cache when roaming onto Relay-only transport.
      const nextHttpBase = next.activeEndpoint?.httpBaseUrl ?? null;
      if (prevHttpBaseRef.current && !nextHttpBase) {
        invalidateHttpMediaUrls();
      }
      if (next.phase === 'connected') {
        prevHttpBaseRef.current = nextHttpBase;
      }
      if (next.phase === 'offline' || next.phase === 'revoked') {
        setActiveThreads({});
      }
    });

    const unsubChat = bridge.on<ChatSnapshot>('chat:snapshot', (snap) => {
      applySnapshot(snap);
    });

    const unsubChatDelta = bridge.on<ChatDeltaPayload<Message, ChatSnapshot>>('chat:delta', (delta) => {
      if (!delta || typeof delta.rev !== 'number') return;
      const live = bridge.getState();
      if (live.host?.hostId !== lastSyncedHostIdRef.current) return;
      const sameEpoch = revisionEpochRef.current === live.chatRevisionEpoch;
      if (sameEpoch && chatHydratedRef.current && delta.rev <= chatRevRef.current) return;
      if (delta.fullSnapshot) {
        chatRevRef.current = delta.rev;
        revisionEpochRef.current = live.chatRevisionEpoch;
        chatHydratedRef.current = true;
        applySnapshot(delta.fullSnapshot);
        return;
      }
      if (!chatHydratedRef.current || !sameEpoch) {
        void syncChatFromHost({ noticedRev: delta.rev });
        return;
      }
      const current = serverSnapshotRef.current;
      if (!current || (chatRevRef.current > 0 && delta.baseRev !== chatRevRef.current)) {
        // Missed a frame or fresh client -> resync via bounded delta catch-up / full snapshot.
        void syncChatFromHost({ noticedRev: delta.rev });
        return;
      }
      const updated = applyChatDelta(current, delta);
      if (!updated) {
        void syncChatFromHost({ forceFull: true });
        return;
      }
      chatRevRef.current = delta.rev;
      retainPagedHistory(current, delta.conversation);
      applySnapshot(updated);
    });

    const unsubReactions = bridge.on<ChatMessageUpdate>('chat:messageUpdated', (update) => {
      if (update?.message && bridge.getState().host?.hostId === lastSyncedHostIdRef.current)
        applyReactionUpdates(update.conversationId, [update.message]);
    });

    const unsubCompany = bridge.on('company:changed', () => void refreshCompanyProfile());

    const unsubProgress = bridge.on<WorkerProgressEvent>('work:progress', (evt) => {
      setProgress(evt);
      setActiveThreads((prev) => applyWorkerProgressToThreads(prev, evt));
    });

    const unsubTasks = bridge.on<WorkTask>('work:taskChanged', (updated) => {
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === updated.id);
        if (idx === -1) return [updated, ...prev].slice(0, 40);
        const copy = [...prev];
        copy[idx] = updated;
        return copy;
      });
    });

    const saved = loadPairedHost();
    let disposed = false;
    if (saved) {
      lastSyncedHostIdRef.current = saved.hostId;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const read = Promise.race([
        loadCachedChatSnapshot(saved.hostId),
        new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), 500); }),
      ]).then((cached) => {
        if (disposed || !cached || chatSnapshotRef.current) return;
        const current = bridge.getState();
        if (current.host?.hostId !== saved.hostId || current.phase === 'revoked') return;
        chatRevRef.current = cached.rev;
        revisionEpochRef.current = cached.revisionEpoch;
        chatHydratedRef.current = false;
        applySnapshot(cached.snapshot);
      }).finally(() => {
        clearTimeout(timeout);
        if (cachedChatReadRef.current === read) cachedChatReadRef.current = null;
      });
      cachedChatReadRef.current = read;
      void bridge.connect(saved);
    }

    let resumeKeyboardTimer: number | null = null;
    const scheduleResumeKeyboardSync = () => {
      if (resumeKeyboardTimer !== null) window.clearTimeout(resumeKeyboardTimer);
      resumeKeyboardTimer = window.setTimeout(() => {
        resumeKeyboardTimer = null;
        syncViewportKeyboard();
      }, 120);
    };

    const unsubLifecycle = subscribeAndroidLifecycle({
      onAppStateChange: (isActive) => {
        appActiveRef.current = isActive;
        bridge.setAppLifecycle(isActive, prefsRef.current.keepAliveEnabled);
        if (isActive) void flushOutbox();
      },
      onResume: () => {
        scheduleResumeKeyboardSync();
        // If the user just returned from Android "Install unknown apps" settings, resume install automatically.
        if (mobileUpdateRef.current.phase === 'permission_required' && !installingUpdateRef.current) {
          void canInstallAndroidPackages().then((granted) => {
            if (!granted) return;
            const pendingPath = mobileUpdateRef.current.pendingFilePath ?? undefined;
            void installDownloadedAndroidApk(pendingPath).then((res) => {
              if (res.ok) {
                setMobileUpdate((prev) => ({
                  ...prev,
                  phase: 'installing',
                  percent: 100,
                  notice: '已授权，正在拉起系统安装界面…',
                }));
              }
            });
          });
        }
      },
      onNetworkChange: (status) => {
        bridge.setNetworkStatus(status);
      },
      onShare: (payload) => {
        setPendingShare(payload);
      },
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        scheduleResumeKeyboardSync();
        if (!isAndroidNative()) {
          if (typeof navigator.onLine === 'boolean') {
            bridge.setNetworkStatus({ connected: navigator.onLine, connectionType: navigator.onLine ? 'unknown' : 'none' });
          }
          appActiveRef.current = true;
          bridge.setAppLifecycle(true, prefsRef.current.keepAliveEnabled);
          void flushOutbox();
        }
      } else if (!isAndroidNative()) {
        appActiveRef.current = false;
        bridge.setAppLifecycle(false, prefsRef.current.keepAliveEnabled);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      if (outboxRetryRef.current !== null) clearTimeout(outboxRetryRef.current);
      outboxRetryRef.current = null;
      if (resumeKeyboardTimer !== null) window.clearTimeout(resumeKeyboardTimer);
      profileRequestRef.current += 1;
      unsubState();
      unsubChat();
      unsubChatDelta();
      unsubReactions();
      unsubCompany();
      unsubProgress();
      unsubTasks();
      unsubLifecycle();
      document.removeEventListener('visibilitychange', onVisibility);
      bridge.disconnect('offline');
    };
  }, [
    applyReactionUpdates,
    refreshHistoryReactions,
    applySnapshot,
    bridge,
    flushOutbox,
    refreshCompanyProfile,
    retainPagedHistory,
    syncChatFromHost,
    syncViewportKeyboard,
  ]);

  const refreshTasks = useCallback(async () => {
    if (bridge.getState().phase !== 'connected') return;
    const list = await bridge
      .call<WorkTask[]>('work.listTasks', { limit: 30 }, { timeoutMs: 15_000, waitForConnectionMs: 3_000 })
      .catch(() => null);
    if (Array.isArray(list)) setTasks(list);
  }, [bridge]);

  // Sync state & drain Outbox on each connection epoch while preserving loaded history across roaming blips.
  useEffect(() => {
    if (connection.phase !== 'connected' || connection.networkOffline) return;
    const currentHostId = connection.host?.hostId ?? null;
    if (lastSyncedHostIdRef.current !== currentHostId) {
      lastSyncedHostIdRef.current = currentHostId;
      chatHydratedRef.current = false;
      serverSnapshotRef.current = null;
      revisionEpochRef.current = undefined;
      chatSnapshotRef.current = null;
      setChatSnapshot(null);
      void clearCachedChatSnapshot();
      prependedMessagesRef.current.clear();
      exhaustedOlderRef.current.clear();
      chatRevRef.current = 0;
    }
    if (revisionEpochRef.current !== connection.chatRevisionEpoch) chatHydratedRef.current = false;
    void flushOutbox();

    const isSeamless = connection.lastReconnectMode === 'seamless';
    const revMatches =
      connection.initialChatRev !== null &&
      chatHydratedRef.current &&
      chatRevRef.current > 0 &&
      connection.initialChatRev === chatRevRef.current &&
      Boolean(chatSnapshotRef.current);

    if (!(isSeamless && revMatches)) {
      void syncChatFromHost();
    }
    if (
      needsHostDataRefresh({
        isSeamless,
        profileHostId: hostProfileRef.current?.hostId,
        currentHostId,
      })
    ) {
      void refreshCompanyProfile();
      void refreshTasks();
    }
  }, [
    connection.connectionEpoch,
    connection.chatRevisionEpoch,
    connection.host?.hostId,
    connection.initialChatRev,
    connection.lastReconnectMode,
    connection.networkOffline,
    connection.phase,
    flushOutbox,
    refreshCompanyProfile,
    refreshTasks,
    syncChatFromHost,
  ]);

  useEffect(() => {
    const activeHostName = connection.host?.hostName || 'Buddy Desktop';
    const shouldKeepAlive =
      prefs.keepAliveEnabled && Boolean(connection.host) && connection.phase !== 'unpaired';
    void setAndroidKeepAlive(shouldKeepAlive, activeHostName);
    bridge.setAppLifecycle(appActiveRef.current, prefs.keepAliveEnabled);
  }, [bridge, connection.host, connection.phase, prefs.keepAliveEnabled]);

  // 聊天快照落盘（防抖）：页面重建后先显示上次内容，只增量同步新消息。
  useEffect(() => {
    const hostId = connection.host?.hostId;
    const snapshot = serverSnapshotRef.current;
    if (!hostId || !snapshot || !chatHydratedRef.current || connection.phase === 'revoked') return undefined;
    const rev = chatRevRef.current;
    const revisionEpoch = revisionEpochRef.current;
    const timer = window.setTimeout(() => {
      void saveCachedChatSnapshot({
        hostId,
        rev,
        revisionEpoch,
        savedAt: Date.now(),
        snapshot,
      }).catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [chatSnapshot, connection.host?.hostId, connection.phase]);

  useEffect(() => {
    if (connection.phase !== 'revoked' && connection.phase !== 'unpaired') return;
    if (connection.phase === 'unpaired' && loadPairedHost()) return;
    chatRevRef.current = 0;
    chatHydratedRef.current = false;
    chatSnapshotRef.current = null;
    serverSnapshotRef.current = null;
    revisionEpochRef.current = undefined;
    prependedMessagesRef.current.clear();
    exhaustedOlderRef.current.clear();
    setChatSnapshot(null);
    void clearCachedChatSnapshot();
  }, [connection.phase]);

  const signalBuddyTyping = useCallback(() => {
    setBuddyListening(true);
    if (listenTimerRef.current !== null) window.clearTimeout(listenTimerRef.current);
    listenTimerRef.current = window.setTimeout(() => {
      listenTimerRef.current = null;
      setBuddyListening(false);
    }, 1400);
  }, []);

  const signalBuddySent = useCallback(() => {
    if (listenTimerRef.current !== null) {
      window.clearTimeout(listenTimerRef.current);
      listenTimerRef.current = null;
    }
    setBuddyListening(false);
  }, []);

  const loadOlderMessages = useCallback(
    async (conversationId: string): Promise<number> => {
      const state = bridge.getState();
      if (loadingOlder || state.phase !== 'connected') return 0;
      const conv = chatSnapshot?.conversations.find((c) => c.id === conversationId);
      const earliestId = conv?.messages[0]?.id;
      if (!earliestId) return 0;
      setLoadingOlder(true);
      try {
        const page = await bridge.call<ChatMessagePage>(
          'chat.loadOlderMessages',
          {
            conversationId,
            beforeMessageId: earliestId,
          },
          { timeoutMs: 20_000, connectionEpoch: state.connectionEpoch },
        );
        const latest = bridge.getState();
        if (latest.host?.hostId !== state.host?.hostId || latest.connectionEpoch !== state.connectionEpoch || latest.phase !== 'connected') return 0;
        const existingPrepended = prependedMessagesRef.current.get(conversationId) ?? [];
        const seenIds = new Set(existingPrepended.map((m) => m.id));
        const uniqueOlder = page.messages.filter((m) => !seenIds.has(m.id));
        prependedMessagesRef.current.set(conversationId, [...uniqueOlder, ...existingPrepended]);
        if (!page.hasMore) exhaustedOlderRef.current.add(conversationId);
        if (serverSnapshotRef.current) applySnapshot(serverSnapshotRef.current);
        return page.messages.length;
      } finally {
        setLoadingOlder(false);
      }
    },
    [applySnapshot, bridge, chatSnapshot?.conversations, loadingOlder],
  );

  const checkForAppUpdate = useCallback(
    async (options?: { silent?: boolean }): Promise<MobileUpdateCheckResult | null> => {
      if (checkingUpdateRef.current) return mobileUpdateRef.current.result;
      const silent = options?.silent ?? false;
      checkingUpdateRef.current = true;
      setMobileUpdate((prev) => ({
        ...prev,
        checking: true,
        ...(silent ? {} : { notice: null }),
      }));
      try {
        const version = mobileUpdateRef.current.appVersion;
        const res = await checkMobileUpdate(version);
        if (res.available) {
          saveLastMobileUpdateCheckAt(Date.now());
        }
        setMobileUpdate((prev) => ({
          ...prev,
          checking: false,
          result: res,
          fallbackUrl: res.githubDownloadUrl ?? res.releaseUrl ?? prev.fallbackUrl,
          notice: silent
            ? prev.notice
            : res.error && !res.available
              ? res.error
              : !res.hasUpdate && res.latestVersion
                ? `当前已是最新版本（v${version}）`
                : null,
        }));
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setMobileUpdate((prev) => ({
          ...prev,
          checking: false,
          ...(silent ? {} : { notice: msg }),
        }));
        return null;
      } finally {
        checkingUpdateRef.current = false;
      }
    },
    [],
  );

  const retryPendingApkInstall = useCallback(async () => {
    if (installingUpdateRef.current) return;
    installingUpdateRef.current = true;
    try {
      const pendingPath = mobileUpdateRef.current.pendingFilePath ?? undefined;
      const res = await installDownloadedAndroidApk(pendingPath);
      if (res.ok) {
        setMobileUpdate((prev) => ({
          ...prev,
          phase: 'installing',
          percent: 100,
          notice: '已拉起系统安装界面，按提示确认即可完成覆盖升级',
        }));
      } else if (res.permissionRequired) {
        setMobileUpdate((prev) => ({
          ...prev,
          phase: 'permission_required',
          pendingFilePath: res.filePath ?? prev.pendingFilePath,
          notice: res.message || '请在系统设置中允许 Buddy 安装未知应用，返回后将自动继续安装',
        }));
      } else {
        setMobileUpdate((prev) => ({
          ...prev,
          phase: 'error',
          notice: res.message || '无法拉起系统安装器，请重新下载或改用浏览器下载',
        }));
      }
    } finally {
      installingUpdateRef.current = false;
    }
  }, []);

  const startAppUpdateInstall = useCallback(async () => {
    const current = mobileUpdateRef.current;
    if (!current.result || installingUpdateRef.current) return;
    if (current.phase === 'permission_required' && current.pendingFilePath) {
      await retryPendingApkInstall();
      return;
    }
    installingUpdateRef.current = true;
    setMobileUpdate((prev) => ({
      ...prev,
      phase: 'preparing',
      percent: null,
      receivedBytes: 0,
      totalBytes: prev.result?.size ?? 0,
      notice: '正在准备安装包下载通道…',
    }));
    try {
      const target = await resolveMobileUpdateDownloadUrl(current.result);
      if (!target) {
        setMobileUpdate((prev) => ({
          ...prev,
          phase: 'error',
          notice: '未找到可用的安装包下载地址',
        }));
        return;
      }
      setMobileUpdate((prev) => ({
        ...prev,
        fallbackUrl: target.url,
        notice: '正在下载新版安装包…',
      }));

      const isDirectApk =
        /\.apk(?:$|[?#])/i.test(target.url) || target.url.includes('/api/download/android-apk');

      if (isAndroidNative() && isDirectApk) {
        const res = await downloadAndInstallAndroidApk({
          url: target.url,
          fileName: target.fileName ?? current.result.fileName,
          expectedSha256: current.result.sha256,
        });
        if (res.ok) {
          setMobileUpdate((prev) => ({
            ...prev,
            phase: 'installing',
            percent: 100,
            pendingFilePath: res.filePath ?? prev.pendingFilePath,
            notice: '安装包校验通过，已拉起系统安装界面',
          }));
        } else if (res.permissionRequired) {
          setMobileUpdate((prev) => ({
            ...prev,
            phase: 'permission_required',
            percent: 100,
            pendingFilePath: res.filePath ?? prev.pendingFilePath,
            notice: res.message || '请在系统设置中允许 Buddy 安装未知应用，返回后将自动继续安装',
          }));
        } else if (res.cancelled) {
          setMobileUpdate((prev) => ({
            ...prev,
            phase: 'idle',
            percent: null,
            notice: '已取消更新下载',
          }));
        } else {
          setMobileUpdate((prev) => ({
            ...prev,
            phase: 'error',
            notice: res.message || '应用内下载失败，可重试或改用浏览器下载',
          }));
        }
        return;
      }

      const opened = await openExternalUrl(target.url);
      setMobileUpdate((prev) => ({
        ...prev,
        phase: opened ? 'idle' : 'error',
        notice: opened
          ? '已在系统浏览器打开安装包下载链接'
          : '无法打开下载链接，请稍后重试',
      }));
    } catch (err) {
      setMobileUpdate((prev) => ({
        ...prev,
        phase: 'error',
        notice: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      installingUpdateRef.current = false;
    }
  }, [retryPendingApkInstall]);

  const cancelAppUpdateDownload = useCallback(async () => {
    await cancelAndroidApkDownload();
    setMobileUpdate((prev) => ({
      ...prev,
      phase: 'idle',
      percent: null,
      notice: '已取消下载',
    }));
  }, []);

  const openAppUpdateInBrowser = useCallback(async () => {
    const current = mobileUpdateRef.current;
    const url =
      current.fallbackUrl ??
      current.result?.githubDownloadUrl ??
      current.result?.releaseUrl;
    if (!url) return;
    await openExternalUrl(url);
  }, []);

  const dismissUpdateBanner = useCallback((version: string) => {
    saveDismissedMobileUpdateVersion(version);
    setMobileUpdate((prev) => ({ ...prev, dismissedVersion: version }));
  }, []);

  // Load native app version once & subscribe to native APK download progress events.
  useEffect(() => {
    let alive = true;
    void getMobileAppVersionInfo('0.1.0').then((info) => {
      if (!alive) return;
      appVersionReadyRef.current = true;
      setMobileUpdate((prev) => ({ ...prev, appVersion: info.version }));
    });
    const unsubProgress = subscribeApkDownloadProgress((evt) => {
      if (!alive) return;
      setMobileUpdate((prev) => {
        if (evt.phase === 'cancelled') {
          return { ...prev, phase: 'idle', percent: null };
        }
        return {
          ...prev,
          phase: evt.phase,
          percent:
            typeof evt.percent === 'number'
              ? evt.percent >= 0
                ? Math.min(100, evt.percent)
                : null
              : prev.percent,
          receivedBytes:
            typeof evt.receivedBytes === 'number' ? evt.receivedBytes : prev.receivedBytes,
          totalBytes:
            typeof evt.totalBytes === 'number' && evt.totalBytes > 0
              ? evt.totalBytes
              : prev.totalBytes,
          ...(evt.message ? { notice: evt.message } : {}),
        };
      });
    });
    return () => {
      alive = false;
      unsubProgress();
    };
  }, []);

  // Silent background update check (once per 6 hours): prefers connected desktop proxy, falls back to direct GitHub after 5s.
  useEffect(() => {
    if (autoCheckedThisSessionRef.current) return undefined;
    if (!shouldAutoCheckMobileUpdate(loadLastMobileUpdateCheckAt())) {
      autoCheckedThisSessionRef.current = true;
      return undefined;
    }
    const triggerCheck = () => {
      if (autoCheckedThisSessionRef.current || !appVersionReadyRef.current) return;
      autoCheckedThisSessionRef.current = true;
      void checkForAppUpdate({ silent: true });
    };
    if (connection.phase === 'connected') {
      const timer = window.setTimeout(triggerCheck, 1_200);
      return () => window.clearTimeout(timer);
    }
    const fallbackTimer = window.setTimeout(triggerCheck, 5_000);
    return () => window.clearTimeout(fallbackTimer);
  }, [checkForAppUpdate, connection.phase, mobileUpdate.appVersion]);

  const companyProfile =
    hostProfile?.hostId === connection.host?.hostId ? (hostProfile?.profile ?? null) : null;
  const visibleOutbox = useMemo(() => outbox.filter((item) => item.hostId === connection.host?.hostId), [outbox, connection.host?.hostId]);
  const assistantDisplayName = companyProfile?.assistantName?.trim() || 'Buddy';

  const value = useMemo<RemoteContextValue>(
    () => ({
      bridge,
      connection,
      chatSnapshot,
      companyProfile,
      assistantDisplayName,
      tasks,
      progress,
      activeThreads,
      prefs,
      resolvedTheme,
      keyboardOpen,
      pendingShare,
      outbox: visibleOutbox,
      mobileUpdate,
      checkForAppUpdate,
      startAppUpdateInstall,
      retryPendingApkInstall,
      cancelAppUpdateDownload,
      openAppUpdateInBrowser,
      dismissUpdateBanner,
      enqueueOutgoingMessage,
      toggleReaction,
      retryOutboxItem,
      cancelOutboxItem,
      consumePendingShare: () => setPendingShare(null),
      updatePrefs: (patch) => setPrefs(saveMobilePrefs(patch)),
      refreshChat: async (opts) => {
        await syncChatFromHost({ forceFull: opts?.forceFull ?? true });
      },
      loadOlderMessages,
      loadingOlder,
      refreshTasks,
      signalBuddyTyping,
      signalBuddySent,
    }),
    [
      activeThreads,
      assistantDisplayName,
      bridge,
      cancelAppUpdateDownload,
      cancelOutboxItem,
      chatSnapshot,
      checkForAppUpdate,
      companyProfile,
      connection,
      dismissUpdateBanner,
      enqueueOutgoingMessage,
      toggleReaction,
      keyboardOpen,
      loadOlderMessages,
      loadingOlder,
      mobileUpdate,
      openAppUpdateInBrowser,
      visibleOutbox,
      pendingShare,
      prefs,
      progress,
      refreshTasks,
      resolvedTheme,
      retryOutboxItem,
      retryPendingApkInstall,
      signalBuddySent,
      signalBuddyTyping,
      startAppUpdateInstall,
      syncChatFromHost,
      tasks,
    ],
  );

  return (
    <RemoteContext.Provider value={value}>
      <BuddyAvatarProvider bridge={bridge}>
        <BuddyListeningContext.Provider value={buddyListening}>
          {children}
        </BuddyListeningContext.Provider>
      </BuddyAvatarProvider>
    </RemoteContext.Provider>
  );
}

export function useBuddyListening(): boolean {
  return useContext(BuddyListeningContext);
}

export function useRemote(): RemoteContextValue {
  const ctx = useContext(RemoteContext);
  if (!ctx) throw new Error('useRemote 必须在 RemoteProvider 内使用');
  return ctx;
}
