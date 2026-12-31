import { classifyMediaFileName as classifyLibraryMedia } from './mediaFormats';
import { partitionTaskArtifacts } from './artifacts';
import type { Conversation, WorkTask } from './domain';
import { formatFileSize } from './fileIcons';
import type { DocPreviewSource } from './ipc';
import { normalizeArtifactRelPath } from './libraryDeletion';
import { collectLibraryContent, type LibraryArtifact, type LibraryHistory } from './libraryHistory';

export { classifyLibraryMedia };

export type LibraryTab = 'files' | 'media';
export type LibrarySortMode = 'recent' | 'name';

export interface LibraryFileEntry {
  key: string;
  name: string;
  subtitle: string;
  sizeBytes?: number;
  orderIndex: number;
  taskId?: string;
  relPath?: string;
  localPath?: string;
  previewSource: DocPreviewSource;
}

export interface LibraryMediaEntry {
  key: string;
  kind: 'image' | 'video' | 'audio';
  title: string;
  subtitle: string;
  sizeBytes?: number;
  cacheKey: string;
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
  localPath?: string;
  previewSource?: DocPreviewSource;
  orderIndex: number;
}

export interface LibrarySourceLabels {
  taskDeliverable: string;
  taskMedia: string;
  chatFile: string;
  chatMedia: string;
  chatAttachment: string;
  image: string;
  video: string;
  audio: string;
}

function basenameFromPath(rawPath: string): string {
  return rawPath.split(/[\\/]/).pop() || rawPath;
}

// 优先使用完整历史。首次加载或旧服务器没有历史接口时，使用最近任务和会话。
export function collectLibraryEntries(input: {
  tasks?: readonly Pick<WorkTask, 'id' | 'title' | 'updatedAt' | 'artifacts' | 'contract'>[];
  conversations?: readonly Conversation[];
  history?: LibraryHistory | null;
  labels: LibrarySourceLabels;
  hiddenKeys?: ReadonlySet<string>;
}): { fileEntries: LibraryFileEntry[]; mediaEntries: LibraryMediaEntry[] } {
  const { tasks = [], conversations = [], history, labels, hiddenKeys } = input;
  const files: LibraryFileEntry[] = [];
  const media: LibraryMediaEntry[] = [];
  const seen = new Set<string>(hiddenKeys ?? []);
  const taskArtifactsById = new Map<string, Set<string>>();
  let order = 0;

  const addArtifact = (taskId: string, taskTitle: string, relPath: string, bytes: number) => {
    const name = basenameFromPath(relPath);
    const mediaKind = classifyLibraryMedia(name);
    if (mediaKind) {
      const mediaKey = `media:artifact:${taskId}:${relPath}`;
      if (seen.has(mediaKey)) return;
      seen.add(mediaKey);
      media.push({
        key: mediaKey,
        kind: mediaKind,
        title: name,
        subtitle: taskTitle || labels.taskMedia,
        sizeBytes: bytes,
        cacheKey: `${mediaKind}:artifact:${taskId}:${relPath}`,
        taskId,
        relPath,
        previewSource: { kind: 'artifact', taskId, relPath },
        orderIndex: order++,
      });
    } else {
      const docKey = `doc:artifact:${taskId}:${relPath}`;
      if (seen.has(docKey)) return;
      seen.add(docKey);
      files.push({
        key: docKey,
        name,
        subtitle: taskTitle || labels.taskDeliverable,
        sizeBytes: bytes,
        orderIndex: order++,
        taskId,
        relPath,
        previewSource: {
          kind: 'artifact',
          taskId,
          relPath,
        },
      });
    }
  };

  if (history) {
    // 旧服务器返回未分类的历史，合并所有分页后再按任务判断。
    const legacy = new Map<string, LibraryArtifact[]>();
    const artifacts: LibraryArtifact[] = [];
    for (const file of history.artifacts) {
      if (file.isDeliverable === undefined) {
        const group = legacy.get(file.taskId) ?? [];
        group.push(file);
        legacy.set(file.taskId, group);
      } else if (file.isDeliverable) artifacts.push(file);
    }
    const outputs = new Map(tasks.map((task) => [task.id, task.contract?.outputs]));
    for (const [taskId, group] of legacy) {
      artifacts.push(...partitionTaskArtifacts(group, outputs.get(taskId)).deliverables);
    }
    artifacts.sort(
      (a, b) => b.taskUpdatedAt - a.taskUpdatedAt || a.relPath.localeCompare(b.relPath),
    );
    for (const artifact of artifacts) {
      const paths = taskArtifactsById.get(artifact.taskId) ?? new Set<string>();
      paths.add(normalizeArtifactRelPath(artifact.relPath));
      taskArtifactsById.set(artifact.taskId, paths);
      addArtifact(
        artifact.taskId,
        artifact.taskTitle,
        normalizeArtifactRelPath(artifact.relPath),
        artifact.bytes,
      );
    }
  } else {
    const sortedTasks = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const task of sortedTasks) {
      const artifactPaths = new Set<string>();
      taskArtifactsById.set(task.id, artifactPaths);
      const { deliverables } = partitionTaskArtifacts(task.artifacts ?? [], task.contract?.outputs);
      for (const artifact of deliverables) {
        const relPath = normalizeArtifactRelPath(artifact.relPath);
        artifactPaths.add(relPath);
        addArtifact(task.id, task.title, relPath, artifact.bytes);
      }
    }
  }

  const isVisibleArtifact = (taskId: string, relPath: string): boolean => {
    const knownPaths = taskArtifactsById.get(taskId);
    if (knownPaths) return knownPaths.has(relPath);
    // 快照可能缺少较早的任务，完整历史则必须有对应的交付记录。
    return !history && partitionTaskArtifacts([{ relPath }]).deliverables.length > 0;
  };

  const messages =
    history?.messages ??
    conversations.flatMap((conv) =>
      [...(conv.messages ?? [])].reverse().map((msg) => ({
        id: msg.id,
        conversationId: conv.id,
        content: collectLibraryContent(msg.content ?? []),
        attachments: (msg.attachments ?? []).filter((item) => item.availability !== 'missing'),
      })),
    );
  for (const msg of messages) {
    for (const block of msg.content ?? []) {
      if (block.type === 'file') {
        const relPath = normalizeArtifactRelPath(block.source.relPath);
        if (!isVisibleArtifact(block.source.taskId, relPath)) continue;
        const rawName = block.name || relPath;
        const name = basenameFromPath(rawName);
        const mediaKind = classifyLibraryMedia(relPath) ?? classifyLibraryMedia(name);
        if (mediaKind) {
          const mediaKey = `media:artifact:${block.source.taskId}:${relPath}`;
          if (seen.has(mediaKey)) continue;
          seen.add(mediaKey);
          media.push({
            key: mediaKey,
            kind: mediaKind,
            title: name,
            subtitle: block.title || labels.chatMedia,
            cacheKey: `${mediaKind}:artifact:${block.source.taskId}:${relPath}`,
            taskId: block.source.taskId,
            relPath,
            previewSource: {
              kind: 'artifact',
              taskId: block.source.taskId,
              relPath,
            },
            orderIndex: order++,
          });
        } else {
          const docKey = `doc:artifact:${block.source.taskId}:${relPath}`;
          if (seen.has(docKey)) continue;
          seen.add(docKey);
          files.push({
            key: docKey,
            name,
            subtitle: block.title || labels.chatFile,
            orderIndex: order++,
            taskId: block.source.taskId,
            relPath,
            previewSource: {
              kind: 'artifact',
              taskId: block.source.taskId,
              relPath,
            },
          });
        }
      } else if (block.type === 'image' || block.type === 'video' || block.type === 'audio') {
        const isUrl = block.source.type === 'url';
        const url = block.source.type === 'url' ? block.source.url : undefined;
        const taskId = block.source.type === 'artifact' ? block.source.taskId : undefined;
        const rawRelPath = block.source.type === 'artifact' ? block.source.relPath : undefined;
        const relPath = rawRelPath ? normalizeArtifactRelPath(rawRelPath) : undefined;
        if (!isUrl && (!taskId || !relPath || !isVisibleArtifact(taskId, relPath))) continue;
        const mediaKey = isUrl ? `media:url:${url}` : `media:artifact:${taskId}:${relPath}`;
        if (seen.has(mediaKey)) continue;
        seen.add(mediaKey);
        const fallbackName = relPath ? basenameFromPath(relPath) : undefined;
        const fallbackKindLabel =
          block.type === 'video'
            ? labels.video
            : block.type === 'audio'
              ? labels.audio
              : labels.image;
        media.push({
          key: mediaKey,
          kind: block.type,
          title: block.alt || block.title || fallbackName || fallbackKindLabel,
          subtitle: block.title || labels.chatMedia,
          cacheKey: isUrl
            ? `${block.type}:url:${url}`
            : `${block.type}:artifact:${taskId}:${relPath}`,
          url,
          taskId,
          relPath,
          ...(taskId && relPath ? { previewSource: { kind: 'artifact', taskId, relPath } } : {}),
          orderIndex: order++,
        });
      } else if (block.type === 'markdownImage') {
        const mediaKey = `media:url:${block.url}`;
        if (seen.has(mediaKey)) continue;
        seen.add(mediaKey);
        media.push({
          key: mediaKey,
          kind: 'image',
          title: block.alt || labels.image,
          subtitle: labels.chatMedia,
          cacheKey: `md-image:${block.url}`,
          url: block.url,
          orderIndex: order++,
        });
      }
    }

    for (const att of msg.attachments ?? []) {
      const localPath = 'path' in att && typeof att.path === 'string' ? att.path : undefined;
      const mediaKind = classifyLibraryMedia(att.name, att.mimeType);
      const previewSource: DocPreviewSource = {
        kind: 'attachment',
        messageId: msg.id,
        attachmentId: att.id,
        ...(msg.conversationId ? { conversationId: msg.conversationId } : {}),
      };
      if (mediaKind) {
        const mediaKey = `media:att:${att.id}`;
        if (seen.has(mediaKey)) continue;
        seen.add(mediaKey);
        media.push({
          key: mediaKey,
          kind: mediaKind,
          title: att.name,
          subtitle: att.size
            ? `${labels.chatAttachment} · ${formatFileSize(att.size)}`
            : labels.chatAttachment,
          sizeBytes: att.size,
          cacheKey: `att:${mediaKind}:${msg.id}:${att.id}`,
          messageId: msg.id,
          attachmentId: att.id,
          ...(msg.conversationId ? { conversationId: msg.conversationId } : {}),
          ...(localPath ? { localPath } : {}),
          previewSource,
          orderIndex: order++,
        });
      } else {
        const docKey = `doc:att:${att.id}`;
        if (seen.has(docKey)) continue;
        seen.add(docKey);
        files.push({
          key: docKey,
          name: att.name,
          subtitle: labels.chatAttachment,
          sizeBytes: att.size,
          orderIndex: order++,
          ...(localPath ? { localPath } : {}),
          previewSource,
        });
      }
    }
  }

  return { fileEntries: files, mediaEntries: media };
}

export function filterAndSortFiles(
  entries: readonly LibraryFileEntry[],
  opts: {
    query: string;
    sortMode: LibrarySortMode;
    pinSet: ReadonlySet<string>;
    locale: string;
  },
): LibraryFileEntry[] {
  const lower = opts.query.trim().toLowerCase();
  const filtered = !lower
    ? entries
    : entries.filter(
        (item) =>
          item.name.toLowerCase().includes(lower) || item.subtitle.toLowerCase().includes(lower),
      );
  return [...filtered].sort((a, b) => {
    const aPinned = opts.pinSet.has(a.key);
    const bPinned = opts.pinSet.has(b.key);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (opts.sortMode === 'name') return a.name.localeCompare(b.name, opts.locale);
    return a.orderIndex - b.orderIndex;
  });
}

export function filterAndSortMedia(
  entries: readonly LibraryMediaEntry[],
  opts: {
    query: string;
    sortMode: LibrarySortMode;
    pinSet: ReadonlySet<string>;
    locale: string;
  },
): LibraryMediaEntry[] {
  const lower = opts.query.trim().toLowerCase();
  const filtered = !lower
    ? entries
    : entries.filter(
        (item) =>
          item.title.toLowerCase().includes(lower) || item.subtitle.toLowerCase().includes(lower),
      );
  return [...filtered].sort((a, b) => {
    const aPinned = opts.pinSet.has(a.key);
    const bPinned = opts.pinSet.has(b.key);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (opts.sortMode === 'name') return a.title.localeCompare(b.title, opts.locale);
    return a.orderIndex - b.orderIndex;
  });
}
