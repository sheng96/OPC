import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Clock, History, Loader2, RefreshCw, Reply, Sparkles, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ChatAttachmentRef, Message, MessageQuoteMeta } from '@opc/shared/domain';
import type { DocPreviewSource } from '@opc/shared/ipc';
import {
  extractLeadingQuote,
  formatQuotePreview,
  resolveQuotedMessageTarget,
} from '@opc/shared/quotes';
import { MobileReactionSheet, MobileReactionsBar } from '../components/MobileReactionTray';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { MobileComposer, type MobileComposerHandle } from '../components/MobileComposer';
import {
  ApprovalBlockCard,
  ArtifactFileButton,
  AssistantMessageFooter,
  groupChatContentBlocks,
  MarkdownProse,
  QuestionBlockCard,
  RemoteAttachmentMedia,
  RemoteMediaBlock,
} from '../components/MessageBlocks';
import { hapticTap } from '../native/androidBridge';
import { DocPreviewDialog } from '../shared/DocPreviewDialog';
import { useMobileI18n } from '../shared/mobileI18n';
import type { MobileAvatarSize } from '../styles/mobileAppearance';

const EMPTY_MESSAGES: Message[] = [];

const QUICK_PROMPTS_ZH = [
  '帮我总结一下今天电脑上的工作进度',
  '看看当前桌面浏览器正在打开什么页面',
  '每天早上 9 点帮我整理一份行业早报',
] as const;

const QUICK_PROMPTS_EN = [
  'Summarize my workspace progress on desktop today',
  'Check what pages are open in my desktop browser',
  'Send me a morning industry briefing at 9 AM daily',
] as const;

const HEADER_TOP_PAD: Record<MobileAvatarSize, string> = {
  sm: 'pt-[calc(env(safe-area-inset-top,0px)+6.25rem)]',
  md: 'pt-[calc(env(safe-area-inset-top,0px)+6.75rem)]',
  lg: 'pt-[calc(env(safe-area-inset-top,0px)+7.5rem)]',
  xl: 'pt-[calc(env(safe-area-inset-top,0px)+8rem)]',
};

function messagePlainText(msg: Message): string {
  if (msg.content && msg.content.length > 0) {
    return msg.content
      .map((b) => (b.type === 'markdown' ? b.text : ''))
      .filter(Boolean)
      .join('\n\n');
  }
  return msg.text || '';
}

export function MobileChatPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    bridge,
    connection,
    chatSnapshot,
    assistantDisplayName,
    prefs,
    pendingShare,
    consumePendingShare,
    outbox,
    enqueueOutgoingMessage,
    toggleReaction,
    retryOutboxItem,
    cancelOutboxItem,
    loadOlderMessages,
    loadingOlder,
  } = useRemote();
  const { isEn, t } = useMobileI18n();

  const composerRef = useRef<MobileComposerHandle>(null);
  const [stagedAttachments, setStagedAttachments] = useState<ChatAttachmentRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [previewSource, setPreviewSource] = useState<{
    source: DocPreviewSource;
    title: string;
  } | null>(null);
  const [imageModal, setImageModal] = useState<{ src: string; title: string } | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [pendingJumpTargetId, setPendingJumpTargetId] = useState<string | null>(null);
  const [composerQuote, setComposerQuote] = useState<{
    text: string;
    meta: MessageQuoteMeta;
  } | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpPagesRemainingRef = useRef(0);

  const scrollerRef = useRef<HTMLElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const imageDialogRef = useRef<HTMLDialogElement | null>(null);
  const visibleConversationRef = useRef<string | undefined>(undefined);
  const historyAnchorRef = useRef<{ element: HTMLElement; top: number; headId: string } | null>(null);
  const handledPrefillKeyRef = useRef<string | null>(null);

  const conversation = chatSnapshot?.conversations[0];
  const hasOlderMessages = Boolean(
    conversation && chatSnapshot?.hasOlderMessagesByConversation?.[conversation.id],
  );
  const messages = conversation?.messages ?? EMPTY_MESSAGES;
  const activity = conversation ? chatSnapshot?.activityByConversation[conversation.id] : undefined;
  const isBusy =
    Boolean(activity) &&
    ['thinking', 'delegating', 'working', 'organizing', 'typing'].includes(activity!.phase);
  const showTimestamps = prefs.showTimestamps ?? true;
  const autoScrollChat = prefs.autoScrollChat ?? true;
  const compactDensity = prefs.compactMessageDensity ?? false;
  const quickPrompts = isEn ? QUICK_PROMPTS_EN : QUICK_PROMPTS_ZH;
  const canReact = connection.capabilities?.messageReactions === true;
  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!conversation?.id) return;
      setBannerError(null);
      void toggleReaction(conversation.id, messageId, emoji).catch((error: unknown) => {
        setBannerError(
          error instanceof Error
            ? error.message
            : t('表情回应失败，请重试', 'Failed to save reaction'),
        );
      });
    },
    [conversation?.id, t, toggleReaction],
  );
  const activeReactionUserEmojis = new Set(
    (messages.find((message) => message.id === reactionTargetId)?.reactions ?? [])
      .filter((reaction) => reaction.actor === 'user')
      .map((reaction) => reaction.emoji),
  );
  const handleQuoteMessage = useCallback((message: Message) => {
    const isUser = message.senderId === 'user' || message.senderId === 'boss';
    const raw = messagePlainText(message);
    const text = isUser ? extractLeadingQuote(raw).body || raw : raw;
    if (!text.trim()) return;
    const chars = Array.from(text.trim());
    setComposerQuote({
      text: chars.slice(0, 1200).join('') + (chars.length > 1200 ? '…' : ''),
      meta: {
        actor: isUser ? 'user' : message.senderId === 'router' ? 'assistant' : 'agent',
        messageId: message.id,
        sourceLabel: message.senderName,
      },
    });
    composerRef.current?.focus();
  }, []);
  const scrollAndHighlightMessage = useCallback((messageId: string) => {
    const element = scrollerRef.current?.querySelector<HTMLElement>(
      '[data-message-id="' + CSS.escape(messageId) + '"]',
    );
    if (!element) return false;
    setAtBottom(false);
    element.scrollIntoView({
      block: 'center',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightedMessageId(null), 2200);
    return true;
  }, []);
  useEffect(
    () => () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    },
    [],
  );
  const handleJumpToMessage = useCallback(
    (messageId: string) => {
      if (scrollAndHighlightMessage(messageId)) return;
      setAtBottom(false);
      jumpPagesRemainingRef.current = 20;
      setPendingJumpTargetId(messageId);
    },
    [scrollAndHighlightMessage],
  );
  useEffect(() => {
    if (!pendingJumpTargetId || loadingOlder) return;
    if (scrollAndHighlightMessage(pendingJumpTargetId)) {
      setPendingJumpTargetId(null);
      return;
    }
    if (
      !conversation?.id ||
      !hasOlderMessages ||
      connection.phase !== 'connected' ||
      jumpPagesRemainingRef.current-- <= 0
    ) {
      setPendingJumpTargetId(null);
      setBannerError(t('暂时找不到原消息', 'Original message is unavailable'));
      return;
    }
    void loadOlderMessages(conversation.id).catch((error: unknown) => {
      setPendingJumpTargetId(null);
      setBannerError(
        error instanceof Error ? error.message : t('历史消息加载失败', 'Failed to load history'),
      );
    });
  }, [
    connection.phase,
    conversation?.id,
    hasOlderMessages,
    loadOlderMessages,
    loadingOlder,
    messages,
    pendingJumpTargetId,
    scrollAndHighlightMessage,
    t,
  ]);

  // Consume Android Share Intent payloads directly into composer.
  useEffect(() => {
    if (!pendingShare) return;
    const pieces = [pendingShare.text, pendingShare.url].filter(Boolean).join('\n');
    if (pieces) composerRef.current?.fillDraft(pieces, 'append');
    if (pendingShare.dataBase64 && pendingShare.fileName && connection.phase === 'connected') {
      const bin = atob(pendingShare.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], {
        type: pendingShare.mimeType || 'application/octet-stream',
      });
      void bridge
        .uploadAttachment(blob, pendingShare.fileName, pendingShare.mimeType)
        .then((ref) => setStagedAttachments((prev) => [...prev, ref]))
        .catch((err) => setBannerError(err instanceof Error ? err.message : String(err)));
    }
    consumePendingShare();
  }, [bridge, connection.phase, consumePendingShare, pendingShare]);

  useLayoutEffect(() => {
    const pane = scrollerRef.current;
    if (!pane || pendingJumpTargetId) return;
    const visibleConversation = messages.length > 0 ? conversation?.id : undefined;
    const firstDisplay = visibleConversationRef.current !== visibleConversation;
    visibleConversationRef.current = visibleConversation;
    const anchor = historyAnchorRef.current;
    if (anchor && messages[0]?.id !== anchor.headId) {
      historyAnchorRef.current = null;
      if (pane.contains(anchor.element)) {
        pane.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
        return;
      }
    }
    if (autoScrollChat && (firstDisplay || atBottom)) {
      pane.scrollTop = pane.scrollHeight;
    }
  }, [
    activity?.phase,
    atBottom,
    autoScrollChat,
    conversation?.id,
    messages,
    outbox.length,
    pendingJumpTargetId,
  ]);

  const loadEarlier = async () => {
    if (!conversation || !messages[0]) return;
    const pane = scrollerRef.current;
    const element = pane?.querySelector<HTMLElement>('[data-chat-message]');
    const anchor = element
      ? { element, top: element.getBoundingClientRect().top, headId: messages[0].id }
      : null;
    historyAnchorRef.current = anchor;
    setAtBottom(false);
    try {
      if (!(await loadOlderMessages(conversation.id))) historyAnchorRef.current = null;
    } catch (error) {
      historyAnchorRef.current = null;
      setBannerError(error instanceof Error ? error.message : String(error));
    }
  };

  useEffect(() => {
    if (imageModal && imageDialogRef.current && !imageDialogRef.current.open) {
      imageDialogRef.current.showModal();
    } else if (!imageModal && imageDialogRef.current?.open) {
      imageDialogRef.current.close();
    }
  }, [imageModal]);

  const handleScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(distFromBottom < 80);
  }, []);

  const jumpToBottom = () => {
    setAtBottom(true);
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setBannerError(null);
    try {
      const uploaded: ChatAttachmentRef[] = [];
      for (const file of Array.from(fileList)) {
        const ref = await bridge.uploadAttachment(file, file.name, file.type);
        uploaded.push(ref);
      }
      setStagedAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleSend = useCallback(
    async (draft: string, attachments: ChatAttachmentRef[]) => {
      if (connection.phase === 'revoked' || connection.phase === 'unpaired' || !connection.host) {
        setBannerError(t('当前未配对桌面端，请先完成配对', 'Not paired with desktop Buddy yet'));
        return false;
      }
      void hapticTap('light');
      setBannerError(null);
      setAtBottom(true);
      const accepted = await enqueueOutgoingMessage({
        conversationId: conversation?.id,
        text: composerQuote
          ? composerQuote.text
              .split('\n')
              .map((line) => '> ' + line)
              .join('\n') +
            '\n\n' +
            draft
          : draft,
        quoteMeta: composerQuote?.meta,
        attachments,
      });
      if (!accepted) {
        setBannerError(t('消息发送失败，请重试', 'Failed to queue message'));
        return false;
      }
      setComposerQuote(null);
      if (attachments.length > 0) {
        const sentIds = new Set(attachments.map((attachment) => attachment.id));
        setStagedAttachments((current) =>
          current.filter((attachment) => !sentIds.has(attachment.id)),
        );
      }
      requestAnimationFrame(() => listEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
      return true;
    },
    [composerQuote, connection.host, connection.phase, conversation?.id, enqueueOutgoingMessage, t],
  );

  // Consume Idea / deep-link prefill payload from router location.state once.
  useEffect(() => {
    const state = location.state as { prefillPrompt?: string; autoSend?: boolean } | null;
    const prompt = state?.prefillPrompt?.trim();
    if (!prompt) return;
    if (handledPrefillKeyRef.current === location.key) return;
    handledPrefillKeyRef.current = location.key;

    const shouldAutoSend = Boolean(state?.autoSend);
    navigate('/chat', { replace: true, state: null });
    if (shouldAutoSend && connection.phase === 'connected') {
      void handleSend(prompt, []).then((ok) => {
        if (!ok) composerRef.current?.fillDraft(prompt, 'replace', { focus: false });
      });
    } else {
      composerRef.current?.fillDraft(prompt, 'replace', { focus: true });
    }
  }, [connection.phase, handleSend, location.key, location.state, navigate]);

  const handleStop = async () => {
    void hapticTap('medium');
    await bridge.call('chat.interrupt', { reason: '手机端点击停止' }).catch(() => undefined);
  };

  const previewImage = useCallback(
    (src: string, title: string) => setImageModal({ src, title }),
    [],
  );
  const previewDoc = useCallback(
    (source: DocPreviewSource, title: string) => setPreviewSource({ source, title }),
    [],
  );
  const useBubbleAgent = prefs.chatStyle === 'bubble';
  const topPadClass = prefs.buddyVisible
    ? (HEADER_TOP_PAD[prefs.avatarSize] ?? HEADER_TOP_PAD.lg)
    : 'pt-[calc(env(safe-area-inset-top,0px)+4rem)]';

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[var(--m-bg)]">
      {bannerError ? (
        <div
          role="alert"
          className="relative z-30 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--m-danger)]/20 bg-[var(--m-danger)]/10 px-4 py-2 text-xs text-[var(--m-danger)]"
        >
          <span className="min-w-0 flex-1">{bannerError}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setBannerError(null)}
            className="rounded-lg p-1"
          >
            <X size={15} />
          </button>
        </div>
      ) : null}

      {/* Scrollable conversation stream (clears floating Buddy mascot smoothly) */}
      <main
        ref={scrollerRef}
        onScroll={handleScroll}
        className={`mobile-scroll-pane m-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-5 ${topPadClass}`}
      >
        <div
          className={`mx-auto flex min-h-full max-w-2xl flex-col ${
            compactDensity ? 'space-y-3' : 'space-y-5'
          }`}
        >
          {messages.length === 0 && outbox.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
              <MobileBuddyMark
                size="xl"
                phase={activity?.phase ?? 'idle'}
                animated={prefs.buddyAnimated}
                interactive
              />
              <h2 className="mt-4 text-lg font-semibold tracking-tight text-[var(--m-ink)]">
                {t(`你好，我是 ${assistantDisplayName}`, `Hi, I'm ${assistantDisplayName}`)}
              </h2>
              <p className="mt-1.5 max-w-xs text-[0.8125rem] leading-relaxed text-[var(--m-ink-tertiary)]">
                {t(
                  '随时给电脑发一条指令、拍照片或传文档，成品结果会直接送回手机查阅。',
                  'Send instructions, photos, or documents anytime—results sync right back to your phone.',
                )}
              </p>

              <div className="mt-6 flex w-full max-w-sm flex-col gap-2.5">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      void hapticTap('light');
                      composerRef.current?.fillDraft(prompt);
                    }}
                    className="m-dashed-prompt-btn mobile-touch-target flex items-center gap-2.5 px-4 py-3 text-left text-[0.875rem] font-medium active:scale-[0.99]"
                  >
                    <Sparkles size={15} className="shrink-0 text-[var(--m-action-link)]" />
                    <span className="min-w-0 flex-1">{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {hasOlderMessages && conversation ? (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingOlder || connection.phase !== 'connected'}
                    onClick={() => void loadEarlier()}
                    className="mobile-touch-target inline-flex items-center gap-1.5 rounded-full bg-[var(--m-surface-muted)] px-4 text-xs font-medium text-[var(--m-ink-secondary)] disabled:opacity-50"
                  >
                    {loadingOlder ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <History size={13} />
                    )}
                    {loadingOlder
                      ? t('正在同步更早历史记录…', 'Syncing earlier messages…')
                      : t('加载更早消息与历史媒体', 'Load earlier messages & media')}
                  </button>
                </div>
              ) : null}

              <MobileMessageList
                messages={messages}
                conversationId={conversation?.id}
                assistantDisplayName={assistantDisplayName}
                useBubbleAgent={useBubbleAgent}
                showTimestamps={showTimestamps}
                compactDensity={compactDensity}
                highlightedMessageId={highlightedMessageId}
                canReact={canReact}
                onQuoteMessage={handleQuoteMessage}
                onPreviewImage={previewImage}
                onPreviewDoc={previewDoc}
                onToggleReaction={handleToggleReaction}
                onOpenReactionPicker={setReactionTargetId}
                onJumpToMessage={handleJumpToMessage}
                onError={setBannerError}
              />

              {outbox.length > 0 ? (
                <div className="space-y-2.5 pt-1">
                  {outbox.map((item) => {
                    const parsedOutbox = item.text?.trim()
                      ? extractLeadingQuote(item.text)
                      : { quote: null, body: '' };
                    const hasOutboxMain = Boolean(
                      parsedOutbox.body.trim() ||
                      (item.attachments && item.attachments.length > 0) ||
                      !parsedOutbox.quote,
                    );
                    const quoteTargetName =
                      item.quoteMeta?.actor === 'agent'
                        ? item.quoteMeta.sourceLabel || assistantDisplayName
                        : assistantDisplayName;
                    return (
                      <div key={item.clientMessageId} className="flex flex-col items-end gap-1">
                        <div className="flex w-full flex-col items-end opacity-90">
                          {parsedOutbox.quote ? (
                            <>
                              <div className="m-reply-caption">
                                <Reply size={12} strokeWidth={2} aria-hidden="true" />
                                <span>
                                  {item.quoteMeta?.actor === 'user'
                                    ? t('你回复了自己', 'You replied to yourself')
                                    : t(
                                        `你回复了${quoteTargetName}`,
                                        `You replied to ${quoteTargetName}`,
                                      )}
                                </span>
                              </div>
                              <blockquote
                                data-stacked={hasOutboxMain ? 'true' : 'false'}
                                title={parsedOutbox.quote}
                                className="m-reply-quote-bubble"
                              >
                                <div className="m-reply-quote-clamp">
                                  {formatQuotePreview(parsedOutbox.quote)}
                                </div>
                              </blockquote>
                            </>
                          ) : null}
                          {hasOutboxMain ? (
                            <div
                              data-has-quote={parsedOutbox.quote ? 'true' : undefined}
                              className="buddy-user-bubble max-w-[85%] rounded-[20px] rounded-br-md px-4 py-2.5 text-[0.9375rem] leading-relaxed"
                            >
                              {parsedOutbox.body.trim() ? (
                                <div className="whitespace-pre-wrap break-words">
                                  {parsedOutbox.body}
                                </div>
                              ) : null}
                              {item.attachments && item.attachments.length > 0 ? (
                                <div className="mt-1 text-xs opacity-80">
                                  {t(
                                    `附带 ${item.attachments.length} 个文件`,
                                    `${item.attachments.length} attachment(s)`,
                                  )}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2 pr-1 text-[11px] text-[var(--m-ink-tertiary)]">
                          {item.status === 'failed' ? (
                            <>
                              <span className="text-[var(--m-danger)]">
                                {item.error || t('发送失败', 'Failed to send')}
                              </span>
                              <button
                                type="button"
                                onClick={() => retryOutboxItem(item.clientMessageId)}
                                className="inline-flex items-center gap-0.5 font-semibold text-[var(--m-action-link)]"
                              >
                                <RefreshCw size={11} />
                                {t('重试', 'Retry')}
                              </button>
                            </>
                          ) : item.status === 'sending' ? (
                            <span className="inline-flex items-center gap-1">
                              <Loader2 size={11} className="animate-spin" />
                              {t('发送中…', 'Sending…')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={11} />
                              {t('等待网络恢复自动发送…', 'Queued · Will send once reconnected…')}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => cancelOutboxItem(item.clientMessageId)}
                            className="text-[var(--m-ink-quaternary)] hover:text-[var(--m-ink)]"
                          >
                            {t('取消', 'Cancel')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          )}
          <div ref={listEndRef} className="h-2 shrink-0" />
        </div>
      </main>

      {/* Composer anchor wrapper so Jump-to-latest hovers cleanly above input capsule */}
      <div className="relative shrink-0">
        {!atBottom && messages.length > 0 ? (
          <button
            type="button"
            onClick={jumpToBottom}
            aria-label={t('回到底部最新消息', 'Scroll to bottom')}
            className="absolute -top-14 left-1/2 z-10 inline-flex size-10 -translate-x-1/2 items-center justify-center rounded-full bg-[var(--m-bubble-user)] text-[var(--m-bubble-user-ink)] ring-1 ring-[var(--m-border)] shadow-[var(--m-shadow-float)] transition active:scale-92"
          >
            <ArrowDown size={19} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : null}

        {composerQuote ? (
          <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-[var(--m-surface-muted)] px-3 py-2 text-sm">
            <Reply size={14} aria-hidden="true" />
            <span className="line-clamp-2 flex-1">{formatQuotePreview(composerQuote.text)}</span>
            <button
              type="button"
              onClick={() => setComposerQuote(null)}
              aria-label={t('取消引用', 'Remove quote')}
            >
              <X size={16} />
            </button>
          </div>
        ) : null}
        <MobileComposer
          ref={composerRef}
          stagedAttachments={stagedAttachments}
          onRemoveAttachment={(id) =>
            setStagedAttachments((prev) => prev.filter((item) => item.id !== id))
          }
          onPreviewAttachment={(att) =>
            previewDoc({ kind: 'staged', attachmentId: att.id }, att.name)
          }
          onUploadFiles={handleUploadFiles}
          onSend={handleSend}
          onStop={handleStop}
          onError={setBannerError}
          uploading={uploading}
          isBusy={isBusy}
        />
      </div>

      <DocPreviewDialog
        source={previewSource?.source ?? null}
        title={previewSource?.title}
        onClose={() => setPreviewSource(null)}
      />

      <MobileReactionSheet
        open={Boolean(reactionTargetId)}
        activeUserEmojis={activeReactionUserEmojis}
        onSelect={(emoji) => {
          if (reactionTargetId) handleToggleReaction(reactionTargetId, emoji);
        }}
        onClose={() => setReactionTargetId(null)}
      />

      <dialog
        ref={imageDialogRef}
        aria-label={imageModal?.title || '图片预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (imageDialogRef.current) imageDialogRef.current.returnValue = '';
          setImageModal(null);
        }}
        className="m-auto max-h-[88dvh] max-w-[94vw] rounded-[24px] bg-[var(--m-surface)] p-2 shadow-2xl backdrop:bg-black/75"
      >
        {imageModal ? (
          <div className="relative">
            <img
              src={imageModal.src}
              alt={imageModal.title}
              className="max-h-[80dvh] rounded-2xl object-contain"
            />
            <button
              type="button"
              aria-label="关闭图片预览"
              onClick={() => setImageModal(null)}
              className="mobile-touch-target absolute top-2 right-2 inline-flex items-center justify-center rounded-full bg-black/60 text-white"
            >
              <X size={18} />
            </button>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}

interface MobileMessageListProps {
  messages: Message[];
  conversationId?: string;
  assistantDisplayName: string;
  useBubbleAgent: boolean;
  showTimestamps: boolean;
  compactDensity: boolean;
  highlightedMessageId: string | null;
  canReact: boolean;
  onQuoteMessage: (message: Message) => void;
  onPreviewImage: (src: string, title: string) => void;
  onPreviewDoc: (source: DocPreviewSource, title: string) => void;
  onToggleReaction: (messageId: string, emoji: string) => void;
  onOpenReactionPicker: (messageId: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onError: (message: string | null) => void;
}

const MobileMessageList = memo(function MobileMessageList({
  messages,
  conversationId,
  assistantDisplayName,
  useBubbleAgent,
  showTimestamps,
  compactDensity,
  highlightedMessageId,
  canReact,
  onQuoteMessage,
  onPreviewImage,
  onPreviewDoc,
  onToggleReaction,
  onOpenReactionPicker,
  onJumpToMessage,
  onError,
}: MobileMessageListProps) {
  const { t } = useMobileI18n();
  let lastShownTime = '';
  const rowGapCls = compactDensity ? 'space-y-1.5' : 'space-y-2.5';
  const quoteJumpTargetByMessageId = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i]!;
      const isUserMsg = msg.senderId === 'user' || msg.senderId === 'boss';
      if (!isUserMsg || !msg.text?.startsWith('>')) continue;
      const explicitId = msg.quoteMeta?.messageId?.trim();
      if (explicitId && explicitId !== msg.id) {
        map.set(msg.id, explicitId);
        continue;
      }
      const parsed = extractLeadingQuote(msg.text);
      if (!parsed.quote) continue;
      const resolved = resolveQuotedMessageTarget(messages, msg.id, parsed.quote, msg.quoteMeta);
      if (resolved) map.set(msg.id, resolved);
    }
    return map;
  }, [messages]);

  return (
    <>
      {messages.map((msg) => {
        const isUser = msg.senderId === 'user' || msg.senderId === 'boss';

        if (msg.kind === 'system') {
          return (
            <div key={msg.id} data-chat-message className="flex justify-center py-1">
              <span className="rounded-full bg-[var(--m-surface-muted)] px-3 py-1 text-[0.6875rem] text-[var(--m-ink-tertiary)]">
                {msg.text}
              </span>
            </div>
          );
        }

        const timeDivider = showTimestamps
          ? msg.timeHeader ||
            (msg.timestamp && msg.timestamp !== lastShownTime ? msg.timestamp : null)
          : null;
        if (msg.timestamp) {
          lastShownTime = msg.timestamp;
        }

        if (isUser) {
          return (
            <div
              key={msg.id}
              data-chat-message
              data-message-id={msg.id}
              data-jump-highlighted={highlightedMessageId === msg.id ? 'true' : undefined}
              className={rowGapCls}
            >
              {timeDivider ? (
                <div className="py-1 text-center text-[12px] font-medium text-[var(--m-ink-tertiary)]">
                  {timeDivider}
                </div>
              ) : null}
              <div className="flex flex-col items-end">
                <MobileUserMessageBubble
                  conversationId={conversationId}
                  messageId={msg.id}
                  text={msg.text}
                  quoteMeta={msg.quoteMeta}
                  attachments={msg.attachments}
                  assistantDisplayName={assistantDisplayName}
                  jumpTargetMessageId={quoteJumpTargetByMessageId.get(msg.id)}
                  onJumpToMessage={onJumpToMessage}
                  onPreviewImage={onPreviewImage}
                  onPreviewDoc={onPreviewDoc}
                />
                {canReact ? (
                  <MobileReactionsBar
                    reactions={msg.reactions}
                    align="end"
                    onToggle={(emoji) => onToggleReaction(msg.id, emoji)}
                    onOpenPicker={() => onOpenReactionPicker(msg.id)}
                  />
                ) : null}
                {msg.text?.trim() ? (
                  <button
                    type="button"
                    onClick={() => onQuoteMessage(msg)}
                    aria-label={t('引用回复', 'Quote reply')}
                    className="m-reaction-add-btn"
                  >
                    <Reply size={15} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          );
        }

        const plainText = messagePlainText(msg);
        const groupedBlocks =
          msg.content && msg.content.length > 0 ? groupChatContentBlocks(msg.content) : null;
        const hasMultiFileGroup = Boolean(
          groupedBlocks?.some((group) => group.kind === 'files' && group.items.length >= 2),
        );
        const showIdentityHeader =
          !useBubbleAgent ||
          (Boolean(msg.senderName) &&
            msg.senderId !== 'router' &&
            msg.senderName !== assistantDisplayName);

        return (
          <div
            key={msg.id}
            data-chat-message
            data-message-id={msg.id}
            data-jump-highlighted={highlightedMessageId === msg.id ? 'true' : undefined}
            className={rowGapCls}
          >
            {timeDivider ? (
              <div className="py-1 text-center text-[12px] font-medium text-[var(--m-ink-tertiary)]">
                {timeDivider}
              </div>
            ) : null}
            <article
              className={
                useBubbleAgent
                  ? `m-assistant-bubble ${hasMultiFileGroup ? 'w-[90%] ' : ''}max-w-[90%] ${compactDensity ? 'px-3.5 py-2.5' : 'px-4 py-3.5'}`
                  : 'min-w-0 max-w-full'
              }
            >
              {showIdentityHeader ? (
                <div className="mb-1.5 flex items-center gap-2">
                  <MobileBuddyMark size="xs" animated={false} showShadow={false} showAura={false} />
                  <span className="text-xs font-semibold text-[var(--m-ink-secondary)]">
                    {msg.senderId === 'router'
                      ? assistantDisplayName
                      : msg.senderName || assistantDisplayName}
                  </span>
                  {showTimestamps && msg.timestamp ? (
                    <span className="text-[0.6875rem] text-[var(--m-ink-quaternary)]">
                      {msg.timestamp}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <div className="min-w-0 space-y-2.5">
                {groupedBlocks ? (
                  groupedBlocks.map((group) => {
                    if (group.kind === 'files') {
                      if (group.items.length === 1) {
                        const single = group.items[0]!;
                        return (
                          <ArtifactFileButton
                            key={`file-${single.index}`}
                            block={single.block}
                            onOpenPreview={onPreviewDoc}
                          />
                        );
                      }
                      return (
                        <div key={`files-${group.startIndex}`} className="grid w-full grid-cols-2 gap-2">
                          {group.items.map(({ block, index }) => (
                            <ArtifactFileButton
                              key={`file-${index}`}
                              block={block}
                              compact
                              onOpenPreview={onPreviewDoc}
                            />
                          ))}
                        </div>
                      );
                    }
                    const { block, index } = group;
                    if (block.type === 'markdown') {
                      return (
                        <MarkdownProse
                          key={index}
                          content={block.text}
                          onPreviewImage={onPreviewImage}
                        />
                      );
                    }
                    if (block.type === 'image' || block.type === 'video' || block.type === 'audio') {
                      return (
                        <RemoteMediaBlock
                          key={index}
                          block={block}
                          onPreview={onPreviewImage}
                        />
                      );
                    }
                    if (block.type === 'approval') {
                      return <ApprovalBlockCard key={block.reportId} block={block} />;
                    }
                    if (block.type === 'workflow' && block.kind === 'question') {
                      return <QuestionBlockCard key={block.reportId} block={block} />;
                    }
                    return null;
                  })
                ) : (
                  <MarkdownProse
                    content={msg.text || ''}
                    onPreviewImage={onPreviewImage}
                  />
                )}

                {msg.attachments && msg.attachments.length > 0 ? (
                  <div className="flex flex-col items-start gap-2">
                    {msg.attachments.map((att) => (
                      <RemoteAttachmentMedia
                        key={att.id}
                        conversationId={conversationId}
                        messageId={msg.id}
                        attachment={att}
                        onPreviewImage={onPreviewImage}
                        onOpenDoc={onPreviewDoc}
                      />
                    ))}
                  </div>
                ) : null}
              </div>

              {!msg.streaming ? (
                <>
                  {canReact ? (
                    <MobileReactionsBar
                      reactions={msg.reactions}
                      align="start"
                      onToggle={(emoji) => onToggleReaction(msg.id, emoji)}
                      onOpenPicker={() => onOpenReactionPicker(msg.id)}
                    />
                  ) : null}
                  {plainText.trim() ? (
                    <button
                      type="button"
                      onClick={() => onQuoteMessage(msg)}
                      aria-label={t('引用回复', 'Quote reply')}
                      className="m-reaction-add-btn"
                    >
                      <Reply size={15} aria-hidden="true" />
                    </button>
                  ) : null}
                  <AssistantMessageFooter plainText={plainText} onError={onError} />
                </>
              ) : null}
            </article>
          </div>
        );
      })}
    </>
  );
});

export const MobileUserMessageBubble = memo(function MobileUserMessageBubble({
  conversationId,
  messageId,
  text,
  quoteMeta,
  attachments,
  assistantDisplayName,
  jumpTargetMessageId,
  onJumpToMessage,
  onPreviewImage,
  onPreviewDoc,
}: {
  conversationId?: string;
  messageId: string;
  text?: string;
  quoteMeta?: MessageQuoteMeta;
  attachments?: readonly ChatAttachmentRef[];
  assistantDisplayName: string;
  jumpTargetMessageId?: string;
  onJumpToMessage?: (messageId: string) => void;
  onPreviewImage: (src: string, title: string) => void;
  onPreviewDoc: (source: DocPreviewSource, title: string) => void;
}) {
  const { t } = useMobileI18n();
  const parsed = text?.trim() ? extractLeadingQuote(text) : { quote: null, body: '' };
  const quoteActor = quoteMeta?.actor ?? 'assistant';
  const quoteTargetName =
    quoteActor === 'agent'
      ? quoteMeta?.sourceLabel?.trim() || assistantDisplayName
      : assistantDisplayName;
  const replyCaption =
    quoteActor === 'user'
      ? t('你回复了自己', 'You replied to yourself')
      : t(`你回复了${quoteTargetName}`, `You replied to ${quoteTargetName}`);
  const resolvedJumpTargetId =
    jumpTargetMessageId?.trim() ||
    (quoteMeta?.messageId?.trim() && quoteMeta.messageId.trim() !== messageId
      ? quoteMeta.messageId.trim()
      : undefined);
  const isJumpable = Boolean(resolvedJumpTargetId && onJumpToMessage);
  const hasBody = Boolean(parsed.body.trim());
  const hasAttachments = Boolean(attachments && attachments.length > 0);
  const hasMainBubble = hasBody || hasAttachments || !parsed.quote;

  return (
    <div className="flex w-full flex-col items-end">
      {parsed.quote ? (
        <>
          <div className="m-reply-caption">
            <Reply size={12} strokeWidth={2} aria-hidden="true" />
            <span>{replyCaption}</span>
          </div>
          <blockquote
            data-stacked={hasMainBubble ? 'true' : 'false'}
            data-jumpable={isJumpable ? 'true' : undefined}
            title={isJumpable ? undefined : parsed.quote}
            className="m-reply-quote-bubble"
          >
            {isJumpable ? (
              <button
                type="button"
                aria-description={t('跳转到原消息', 'Jump to original message')}
                title={parsed.quote}
                onClick={() => onJumpToMessage!(resolvedJumpTargetId!)}
                className="m-reply-quote-trigger"
              >
                <span className="m-reply-quote-clamp">{formatQuotePreview(parsed.quote)}</span>
              </button>
            ) : (
              <div className="m-reply-quote-clamp">{formatQuotePreview(parsed.quote)}</div>
            )}
          </blockquote>
        </>
      ) : null}
      {hasMainBubble ? (
        <div
          data-has-quote={parsed.quote ? 'true' : undefined}
          className="buddy-user-bubble max-w-[82%] rounded-[22px] px-4 py-2.5 text-[0.96875rem] leading-[1.55] break-words"
        >
          {hasBody ? <div className="whitespace-pre-wrap">{parsed.body}</div> : null}
          {hasAttachments ? (
            <div className="mt-2 flex w-full flex-col items-end gap-2">
              {attachments!.map((att) => (
                <RemoteAttachmentMedia
                  key={att.id}
                  conversationId={conversationId}
                  messageId={messageId}
                  attachment={att}
                  onPreviewImage={onPreviewImage}
                  onOpenDoc={onPreviewDoc}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
