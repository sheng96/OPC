import type { MessageQuoteMeta } from './domain';

export interface ParsedQuotedMessage {
  quote: string | null;
  body: string;
}

export interface QuoteLookupMessage {
  id: string;
  kind?: string;
  senderId: string;
  text?: string;
  content?: ReadonlyArray<{ type: string; text?: string }>;
  quoteMeta?: {
    actor: 'assistant' | 'user' | 'agent';
    sourceLabel?: string;
    messageId?: string;
  };
}

export function extractLeadingQuote(rawText: string): ParsedQuotedMessage {
  if (!rawText.startsWith('>')) {
    return { quote: null, body: rawText };
  }

  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const blockLines: string[] = [];
  let index = 0;

  while (index < lines.length && lines[index]?.startsWith('>')) {
    blockLines.push(lines[index]!.replace(/^> ?/, ''));
    index += 1;
  }

  const quote = blockLines.join('\n').trim();
  if (!quote) {
    return { quote: null, body: rawText };
  }

  while (index < lines.length && lines[index]?.trim() === '') {
    index += 1;
  }

  const body = lines.slice(index).join('\n').trimStart();
  return { quote, body };
}

export function formatQuotePreview(quoteText: string): string {
  return quoteText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n+[ \t]*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractMessageSearchableText(message: QuoteLookupMessage): string {
  if (message.content && message.content.length > 0) {
    const joined = message.content
      .map((block) =>
        block.type === 'markdown' && typeof block.text === 'string' ? block.text : '',
      )
      .filter(Boolean)
      .join('\n\n');
    if (joined) return joined;
  }
  return message.text ?? '';
}

export function resolveQuotedMessageTarget(
  messages: readonly QuoteLookupMessage[],
  currentMessageId: string,
  quotedText: string,
  quoteMeta?: QuoteLookupMessage['quoteMeta'],
): string | null {
  const explicitId = quoteMeta?.messageId?.trim();
  if (explicitId && explicitId !== currentMessageId) return explicitId;

  const needle = formatQuotePreview(quotedText);
  if (!needle) return null;

  const currentIdx = messages.findIndex((item) => item.id === currentMessageId);
  const searchEnd = currentIdx >= 0 ? currentIdx - 1 : messages.length - 1;
  if (searchEnd < 0) return null;

  const searchNeedle =
    needle.endsWith('…') && needle.length > 24 ? needle.slice(0, -1).trimEnd() : needle;
  if (!searchNeedle) return null;

  const wantsUser = quoteMeta?.actor === 'user';
  let fallbackMatch: string | null = null;

  for (let i = searchEnd; i >= 0; i -= 1) {
    const candidate = messages[i]!;
    if (
      candidate.kind === 'system' ||
      candidate.kind === 'task' ||
      candidate.kind === 'deliverable'
    ) {
      continue;
    }
    const rawCandidateText = extractMessageSearchableText(candidate);
    if (!rawCandidateText) continue;

    const isCandidateUser = candidate.senderId === 'user' || candidate.senderId === 'boss';
    const effectiveText = isCandidateUser
      ? extractLeadingQuote(rawCandidateText).body || rawCandidateText
      : rawCandidateText;
    const haystack = formatQuotePreview(effectiveText);
    if (!haystack.includes(searchNeedle)) continue;

    if (wantsUser ? isCandidateUser : !isCandidateUser) {
      return candidate.id;
    }
    if (!fallbackMatch) fallbackMatch = candidate.id;
  }

  return fallbackMatch;
}

export function normalizeMessageQuoteMeta(raw: unknown): MessageQuoteMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const meta = raw as Record<string, unknown>;
  if (meta.actor !== 'assistant' && meta.actor !== 'user' && meta.actor !== 'agent')
    return undefined;
  const sourceLabel =
    typeof meta.sourceLabel === 'string' ? meta.sourceLabel.trim().slice(0, 80) : '';
  const messageId = typeof meta.messageId === 'string' ? meta.messageId.trim().slice(0, 120) : '';
  return {
    actor: meta.actor,
    ...(sourceLabel ? { sourceLabel } : {}),
    ...(messageId ? { messageId } : {}),
  };
}
