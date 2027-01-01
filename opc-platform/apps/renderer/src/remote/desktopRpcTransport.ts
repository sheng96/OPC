import { runMediaRequest } from '@opc/shared/mediaLoading';
import { IPC, type ChatMediaBridge, type OpcBridge } from '@opc/shared/ipc';
import type { AppUpdateSnapshot, SpeechTranscribeInput, SpeechSynthesizeResult } from '@opc/shared/domain';
import type { LocalCapabilitiesConfig, LocalCapabilityBrowserStatus, LocalCapabilityDetectedBrowser, LocalCapabilityInvokeRequest, LocalCapabilityInvokeResult, LocalCapabilityView } from '@opc/shared/localCapabilities';
import { encodeDesktopValue, decodeDesktopValue } from '@opc/shared/desktopTransport';
import type { RemoteOpcBridge } from '../../../mobile/src/transport/remoteOpcBridge';
import { readMediaBlob } from '../../../mobile/src/transport/readMediaBlob';

export interface LocalNotificationsBridge {
  show(input: {
    title: string;
    body: string;
    conversationId?: string;
    silent?: boolean;
    attention?: boolean;
  }): Promise<{ ok: boolean; reason?: string }>;
  onClick(listener: (payload: { conversationId?: string }) => void): () => void;
}
export interface LocalUpdatesBridge {
  getSnapshot(): Promise<AppUpdateSnapshot>;
  check(): Promise<AppUpdateSnapshot>;
  download(): Promise<AppUpdateSnapshot>;
  install(): Promise<{ ok: boolean; error?: string }>;
  setAutoCheck(enabled: boolean): Promise<AppUpdateSnapshot>;
  skipVersion(version?: string): Promise<AppUpdateSnapshot>;
  remindLater(hours?: number): Promise<AppUpdateSnapshot>;
  dismissPrompt(): Promise<AppUpdateSnapshot>;
  openReleasePage(version?: string): Promise<{ ok: boolean }>;
  onChanged(listener: (snapshot: AppUpdateSnapshot) => void): () => void;
}
export interface LocalIpcBridge {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (payload: unknown) => void): () => void;
}
export interface LocalCapabilitiesBridge {
  list(): Promise<LocalCapabilityView[]>;
  getConfig(): Promise<LocalCapabilitiesConfig>;
  setConfig(config: LocalCapabilitiesConfig): Promise<LocalCapabilitiesConfig>;
  getStatus(): Promise<LocalCapabilityBrowserStatus>;
  detectBrowsers(): Promise<LocalCapabilityDetectedBrowser[]>;
  openWindow(): Promise<{ ok: boolean }>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
  resetProfile(): Promise<LocalCapabilityBrowserStatus>;
  stop(): Promise<LocalCapabilityBrowserStatus>;
  setEnabled(capabilityId: string, enabled: boolean): Promise<LocalCapabilityView[]>;
  onChanged(listener: (views: LocalCapabilityView[]) => void): () => void;
}
export type LocalDesktopBridge = Pick<OpcBridge, 'platform' | 'app' | 'window'> & {
  notifications: LocalNotificationsBridge;
  updates?: LocalUpdatesBridge;
  capabilities?: LocalCapabilitiesBridge;
  ipc?: LocalIpcBridge;
};
declare global { interface Window { opcRemoteLocal?: LocalDesktopBridge } }
type EventHandler<T> = (event: undefined, payload: T) => void;
/** 通道归属：本机执行、本机能力但远程明确拒绍、客户端重映射的标准 RPC、直送 server.invoke 的业务通道。 */
export type ChannelRoute = 'local' | 'unsupported' | 'standard' | 'business';

// Native host operations cannot accidentally act on the server filesystem or desktop.
const nativeGroups = new Set(['wallpaper', 'notifications', 'updates', 'shortcuts', 'desktop', 'browser', 'douyin']);
const localGroups = new Set(['wallpaper', 'shortcuts', 'desktop']);
const desktopTaskChannels = new Set<string>([
  IPC.desktop.inspect, IPC.desktop.show, IPC.desktop.hide, IPC.desktop.capturePreview,
]);
const localChannels = new Set<string>([
  IPC.app.getFavicon, IPC.app.openLocalPath, IPC.app.revealLocalPath,
]);
const nativeChannels = new Set<string>([
  IPC.models.getKey, IPC.memory.openFolder,
  IPC.observatory.openWorkspace, IPC.observatory.revealArtifact,
  IPC.speech.startStream, IPC.speech.pushAudio, IPC.speech.stopStream, IPC.speech.cancelStream,
  IPC.chat.registerDroppedAttachments, IPC.chat.materializeClipboardAttachment,
]);
// 仅存在于 Electron 主进程（OAuth 登录、全文翻译），服务端尚无对应能力。
const nativeOnlyGroups = new Set(['auth', 'translation']);
// 由 createRemoteDesktopBridge 的本机桥直接实现，从不经过 transport 路由。
const localBridgeChannels = new Set<string>([
  IPC.app.getInfo, IPC.app.openExternal,
  IPC.window.minimize, IPC.window.toggleMaximize, IPC.window.close,
]);
interface RemoteFileSavePayload {
  ok: boolean;
  fileName?: string;
  mimeType?: string;
  dataBase64?: string;
  text?: string;
  error?: string;
}

export class DesktopRpcTransport {
  private readonly subscriptions = new Map<object, Map<string, () => void>>();
  private readonly docBlobs = new Map<string, string>();
  // 重映射通道的唯一定义处：路由归属与处理逻辑同源，漏写分支不会静默落到 server.invoke。
  private readonly standardInvokers = new Map<string, (args: unknown[]) => Promise<unknown>>([
    [IPC.artifacts.saveAs, async (args) => this.saveRemoteFile(await this.invokeDesktop<RemoteFileSavePayload>(IPC.artifacts.saveAs, args), 'artifact.bin')],
    [IPC.docPreview.saveAs, async (args) => this.saveRemoteFile(await this.invokeDesktop<RemoteFileSavePayload>(IPC.docPreview.saveAs, args), 'document.bin')],
    [IPC.docPreview.openExternal, async (args) => {
      const payload = await this.invokeDesktop<RemoteFileSavePayload>(IPC.docPreview.saveAs, args);
      if (!payload.ok) return { ok: false, error: payload.error ?? '打开失败' };
      return this.localInvoke<{ ok: boolean; error?: string }>('file:openTemp', {
        defaultName: payload.fileName || 'document.bin',
        ...(typeof payload.dataBase64 === 'string' ? { dataBase64: payload.dataBase64 } : {}),
      });
    }],
    [IPC.usage.exportCsv, async (args) => {
      const payload = await this.invokeDesktop<RemoteFileSavePayload>(IPC.usage.exportCsv, args);
      const saved = await this.saveRemoteFile(payload, 'buddy-usage.csv', { bom: true });
      if (saved.ok) return true;
      if (saved.error === '已取消') return false;
      throw new Error(saved.error ?? '导出失败');
    }],
    [IPC.speech.transcribe, async (args) => {
      const input = args[0] as SpeechTranscribeInput;
      if (!(input?.audio instanceof Uint8Array)) throw new Error('语音转写需要音频字节。');
      let binary = ''; for (const byte of input.audio) binary += String.fromCharCode(byte);
      const { audio: _audio, ...options } = input;
      return this.remote.call('speech.transcribe', { ...options, audioBase64: btoa(binary) }, 60_000);
    }],
    [IPC.speech.synthesize, async (args) => {
      const result = await this.remote.call<Omit<SpeechSynthesizeResult, 'bytes'> & { audioBase64?: string }>('speech.synthesize', args[0], 60_000);
      const { audioBase64, ...metadata } = result;
      return { ...metadata, ...(audioBase64 ? { bytes: Uint8Array.from(atob(audioBase64), char => char.charCodeAt(0)) } : {}) };
    }],
    [IPC.chat.sendMessage, (args) => this.remote.call('chat.sendMessage', args[0])],
    [IPC.chat.setReaction, (args) => this.remote.call('chat.setReaction', args[0])],
    [
      IPC.chat.getMessages,
      (args) =>
        this.remote.call('chat.getMessages', { conversationId: args[0], messageIds: args[1] }),
    ],
    [
      IPC.chatMedia.register,
      async (args) => {
        const { kind } = args[0] as Parameters<ChatMediaBridge['register']>[0];
        const options = args[1] as Parameters<ChatMediaBridge['register']>[1];
        const result = await runMediaRequest(
          () =>
            this.remote.call<{
              ok: boolean;
              token?: string;
              url?: string;
              error?: string;
              thumbnailDataUrl?: string;
            }>(
              'chatMedia.register',
              { ...(args[0] as object), ...(options?.thumbnail ? { thumbnail: true } : {}) },
              {
                timeoutMs: options?.thumbnail ? 35_000 : 20_000,
                connectionEpoch: this.remote.getState().connectionEpoch,
              },
            ),
          options?.signal ?? new AbortController().signal,
          options?.thumbnail ? 35_000 : 20_000,
        );
        if (!result.ok) return result;
        if (options?.thumbnail)
          return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(result.thumbnailDataUrl ?? '')
            ? { ok: true, url: result.thumbnailDataUrl }
            : { ok: false, error: '服务端暂时无法提供视频封面' };
        if (
          !options?.preferBlob &&
          result.url &&
          this.remote.getState().activeEndpoint?.httpBaseUrl
        )
          return { ...result, url: this.remote.resolveAssetUrl(result.url) };
        if (options?.signal && result.token && kind !== 'image') {
          return {
            ok: true,
            blob: await readMediaBlob(this.remote, result.token, kind, options.signal, {
              onProgress: options.onProgress,
            }),
          };
        }
        const data = await this.remote.call<{ ok: boolean; dataUrl?: string; error?: string }>(
          'chatMedia.read',
          { token: result.token },
        );
        return { ok: data.ok, url: data.dataUrl, error: data.error };
      },
    ],
    [IPC.docPreview.openSession, async (args) => {
      const result = await this.remote.call<Awaited<ReturnType<OpcBridge['docPreview']['openSession']>>>('docPreview.openSession', args[0]);
      if (!result.ok || !result.docUrl) return result;
      if (this.remote.getState().activeEndpoint?.httpBaseUrl) return { ...result, docUrl: this.remote.resolveAssetUrl(result.docUrl) };
      if (!result.sessionId) throw new Error('文档预览缺少会话标识。');
      const data = await this.remote.call<{ ok: boolean; base64?: string; mimeType?: string; error?: string }>('docPreview.readAsset', { sessionId: result.sessionId }, 60_000);
      if (!data.ok || !data.base64) throw new Error(data.error || '中继文档预览不可用。');
      const bytes = Uint8Array.from(atob(data.base64), char => char.charCodeAt(0));
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: data.mimeType || 'application/octet-stream' }));
      const old = this.docBlobs.get(result.sessionId); if (old) URL.revokeObjectURL(old);
      this.docBlobs.set(result.sessionId, blobUrl);
      return { ...result, docUrl: blobUrl };
    }],
    [IPC.docPreview.closeSession, async (args) => {
      const sessionId = String(args[0]); const url = this.docBlobs.get(sessionId);
      if (url) URL.revokeObjectURL(url); this.docBlobs.delete(sessionId);
      await this.remote.call('docPreview.closeSession', { sessionId });
    }],
    [IPC.docPreview.readSpreadsheetPage, (args) => this.remote.call('docPreview.readSpreadsheetPage', args[0])],
    [IPC.artifacts.listLibrary, (args) => this.remote.call('artifacts.listLibrary', { cursor: args[0] })],
    [IPC.artifacts.read, (args) => this.remote.call('artifacts.read', { taskId: args[0], relPath: args[1] })],
    [IPC.artifacts.delete, (args) => this.remote.call('artifacts.delete', { taskId: args[0], relPath: args[1] })],
    [IPC.artifacts.deleteBatch, (args) => this.remote.call('artifacts.deleteBatch', { items: args[0] })],
  ]);
  constructor(readonly remote: RemoteOpcBridge, readonly local?: LocalDesktopBridge) {}
  unsupported<T>(channel: string): Promise<T> {
    return Promise.reject(new Error(`当前版本不支持本机能力：${channel}。客户端仅提供窗口控制、外链与文件上传。`));
  }
  localInvoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    if (!this.local?.ipc) return this.unsupported(channel);
    return this.local.ipc.invoke(channel, ...args) as Promise<T>;
  }
  /** 通道归属判定；新增 IPC 通道必须落进四类之一，由 desktopChannelRegistry.test.ts 强制。 */
  routeOf(channel: string): ChannelRoute {
    if (desktopTaskChannels.has(channel)) return 'business';
    const group = channel.split(':')[0] ?? '';
    if (localBridgeChannels.has(channel) || localGroups.has(group) || localChannels.has(channel) || channel === IPC.chat.chooseAttachments) return 'local';
    if (nativeOnlyGroups.has(group) || nativeGroups.has(group) || nativeChannels.has(channel)) return 'unsupported';
    if (this.standardInvokers.has(channel)) return 'standard';
    return 'business';
  }
  async invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    const route = this.routeOf(channel);
    if (route === 'local') {
      if (channel === IPC.chat.chooseAttachments) return this.chooseFiles() as Promise<T>;
      return this.local?.ipc ? this.localInvoke<T>(channel, ...args) : this.unsupported(channel);
    }
    if (route === 'unsupported') return this.unsupported(channel);
    const handler = route === 'standard' ? this.standardInvokers.get(channel) : undefined;
    if (handler) return (await handler(args)) as T;
    // This is the single trust boundary; all public methods have explicit OpcBridge signatures.
    const result = await this.remote.call<unknown>('server.invoke', { channel, args: encodeDesktopValue(args) });
    return this.resolveUrls(decodeDesktopValue(result)) as T;
  }
  on<T>(channel: string, handler: EventHandler<T>): void {
    const group = channel.split(':')[0] ?? '';
    let off: () => void;
    if (nativeGroups.has(group)) {
      if (!localGroups.has(group) || !this.local?.ipc) return;
      off = this.local.ipc.on(channel, (payload) => handler(undefined, payload as T));
      let channels = this.subscriptions.get(handler);
      if (!channels) { channels = new Map(); this.subscriptions.set(handler, channels); }
      channels.get(channel)?.(); channels.set(channel, off);
      return;
    }
    off = this.remote.on<unknown>('server:event', (frame) => {
      if (!frame || typeof frame !== 'object' || !('channel' in frame) || !('payload' in frame)) return;
      if (frame.channel === channel) handler(undefined, this.resolveUrls(decodeDesktopValue(frame.payload)) as T);
    });
    let channels = this.subscriptions.get(handler);
    if (!channels) { channels = new Map(); this.subscriptions.set(handler, channels); }
    channels.get(channel)?.(); channels.set(channel, off);
  }
  off<T>(channel: string, handler: EventHandler<T>): void {
    const channels = this.subscriptions.get(handler); channels?.get(channel)?.(); channels?.delete(channel);
    if (!channels?.size) this.subscriptions.delete(handler);
  }
  removeListener<T>(channel: string, handler: EventHandler<T>): void { this.off(channel, handler); }
  /** 处理服务端下发到当前桌面客户端的本机能力调用，并回传执行结果。 */
  startLocalCapabilities(): () => void {
    if (!this.local?.ipc) return () => {};
    const connectionEpoch = this.remote.getState().connectionEpoch;
    let active = true;
    const changed = () => {
      if (!active || this.remote.getState().connectionEpoch !== connectionEpoch) return;
      void this.remote.call('localCapability.changed', {}, { connectionEpoch }).catch(() => undefined);
    };
    const stopChanged = this.local.ipc.on(IPC.desktop.changedEvent, changed);
    const stopBrowserChanged = this.local.ipc.on('local-capabilities:changed', changed);
    changed();
    const stop = this.remote.on<unknown>('server:event', (frame) => {
      if (!active || this.remote.getState().connectionEpoch !== connectionEpoch) return;
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return;
      const record = frame as { channel?: unknown; payload?: unknown };
      if (record.channel !== 'localCapability:request') return;
      let request: LocalCapabilityInvokeRequest | null = null;
      try {
        const decoded = decodeDesktopValue(record.payload);
        if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
          const raw = decoded as Record<string, unknown>;
          if (typeof raw.requestId === 'string' && typeof raw.capability === 'string' && typeof raw.action === 'string') {
            request = {
              requestId: raw.requestId,
              capability: raw.capability,
              action: raw.action,
              ...(raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args)
                ? { args: raw.args as Record<string, unknown> }
                : {}),
              ...(raw.approved === true ? { approved: true } : {}),
              ...(raw.session && typeof raw.session === 'object' && !Array.isArray(raw.session)
                ? { session: raw.session as NonNullable<LocalCapabilityInvokeRequest['session']> } : {}),
            };
          }
        }
      } catch {
        return;
      }
      if (!request) return;
      const requestId = request.requestId;
      if (!requestId) return;
      const reply = (payload: { ok: boolean; result?: unknown; error?: string; code?: string; approval?: unknown }) => {
        if (!active || this.remote.getState().connectionEpoch !== connectionEpoch) return;
        return this.remote.call('localCapability.respond', { requestId, ...payload }, { connectionEpoch }).catch(() => undefined);
      };
      void this.local!.ipc!.invoke('local-capability:invoke', {
        capability: request.capability,
        action: request.action,
        args: request.args ?? {},
        ...(request.approved === true ? { approved: true } : {}),
        ...(request.session ? { session: request.session } : {}),
      }).then((result) => {
        const response = result as LocalCapabilityInvokeResult | undefined;
        return reply({
          ok: response?.ok === true,
          ...(response?.result !== undefined ? { result: response.result } : {}),
          ...(response?.error ? { error: response.error } : {}),
          ...(response?.code ? { code: response.code } : {}),
          ...(response?.approval ? { approval: response.approval } : {}),
        });
      }).catch((error) => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    });
    return () => {
      active = false;
      stop();
      stopChanged();
      stopBrowserChanged();
      void this.local!.ipc!.invoke('local-capabilities:disconnect').catch(() => undefined);
      void this.local!.ipc!.invoke('desktop:disconnect').catch(() => undefined);
    };
  }
  dispose(): void {
    for (const channels of this.subscriptions.values()) for (const off of channels.values()) off();
    this.subscriptions.clear();
    for (const url of this.docBlobs.values()) URL.revokeObjectURL(url);
    this.docBlobs.clear();
  }
  async uploadFiles(files: readonly File[]) {
    return Promise.all(files.map(file => this.remote.uploadAttachment(file, file.name, file.type)));
  }
  private chooseFiles() {
    return new Promise<Awaited<ReturnType<OpcBridge['chat']['chooseAttachments']>>>((resolve, reject) => {
      const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
      input.onchange = () => { void this.uploadFiles(Array.from(input.files ?? [])).then(resolve, reject); };
      input.addEventListener('cancel', () => resolve([]), { once: true });
      input.click();
    });
  }
  private resolveUrls(value: unknown): unknown {
    if (value instanceof ArrayBuffer || value instanceof Uint8Array) return value;
    if (typeof value === 'string' && /^\/api\/(media|doc)\//.test(value)) return this.remote.resolveAssetUrl(value);
    if (Array.isArray(value)) return value.map(item => this.resolveUrls(item));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.resolveUrls(item)]));
    return value;
  }
  private async invokeDesktop<T>(channel: string, args: unknown[]): Promise<T> {
    const result = await this.remote.call<unknown>('server.invoke', { channel, args: encodeDesktopValue(args) }, { timeoutMs: 60_000 });
    return decodeDesktopValue(result) as T;
  }
  private async saveRemoteFile(
    payload: RemoteFileSavePayload,
    fallbackName: string,
    options: { bom?: boolean } = {},
  ): Promise<{ ok: boolean; path?: string; error?: string }> {
    if (!payload.ok) return { ok: false, error: payload.error ?? '导出失败' };
    return this.localInvoke<{ ok: boolean; path?: string; error?: string }>('file:saveAs', {
      defaultName: payload.fileName || fallbackName,
      ...(typeof payload.dataBase64 === 'string' ? { dataBase64: payload.dataBase64 } : {}),
      ...(typeof payload.text === 'string' ? { text: payload.text, bom: options.bom === true } : {}),
    });
  }
}
