import type { Message } from '@opc/shared/domain';
import type {
  ChatMessagePage,
  ChatMessageUpdate,
  ChatSearchInput,
  ChatSearchPage,
  ChatSnapshot,
  SendMessageInput,
  SetMessageReactionInput,
  SetMessageReactionResult,
} from '@opc/shared/ipc';

/**
 * The single seam between the UI and the Electron main process.
 *
 * The renderer never imports Node, SQLite or the runtime: it reads immutable
 * snapshots and calls intents. Swapping the implementation (mock → real
 * services) must not touch a single component.
 */
export interface ChatTransport {
  getSnapshot(): ChatSnapshot;
  isHydrated?(): boolean;
  subscribe(listener: () => void): () => void;
  loadOlderMessages(conversationId: string, beforeMessageId: string): Promise<ChatMessagePage>;
  searchMessages(input: ChatSearchInput): Promise<ChatSearchPage>;
  sendMessage(input: SendMessageInput): void;
  setReaction(input: SetMessageReactionInput): Promise<SetMessageReactionResult>;
  markRead(conversationId: string): void;
  subscribeMessageUpdates(listener: (update: ChatMessageUpdate | null) => void): () => void;
  getMessages(conversationId: string, messageIds: string[]): Promise<Message[]>;
  supportsReactions(): boolean;
  dispose(): void;
}

export const EMPTY_SNAPSHOT: ChatSnapshot = {
  agents: [],
  conversations: [],
  hasOlderMessagesByConversation: {},
  typingByConversation: {},
  activityByConversation: {},
};

let current: ChatTransport | null = null;

export function setChatTransport(transport: ChatTransport): void {
  current?.dispose();
  current = transport;
}

export function getChatTransport(): ChatTransport {
  if (!current) {
    throw new Error('ChatTransport 未初始化：应用必须由 Electron 主进程启动。');
  }
  return current;
}
