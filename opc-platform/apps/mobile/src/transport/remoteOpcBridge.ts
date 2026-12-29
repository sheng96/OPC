import type { ChatAttachmentRef } from '@opc/shared/domain';
import { encodeBytesToBase64 } from '../native/mobilePcmCapture';
import {
  buildClientAuthTranscript,
  buildHostAuthTranscript,
  buildSessionSalt,
  decryptRemoteFrame,
  deriveDirectionalSessionKeys,
  encryptRemoteFrame,
  generateEcdhKeyPair,
  normalizeCapabilityTier,
  signText,
  verifyTextSignature,
  type DirectionalSessionKeys,
  type EncryptedEnvelope,
  type RemoteCapabilityTier,
  type RemoteClientPlatform,
  type RemoteEndpoint,
  type RemoteEventTopic,
  type RemoteFrame,
  type RemoteMethod,
  type RemoteNegotiatedCapabilities,
  type RemoteWireMessage,
} from '@opc/remote-protocol';
import {
  getOrCreateDeviceIdentity,
  serverOrigin,
  resolveBestEndpoint,
  savePairedHost,
  type MobileDeviceIdentity,
  type MobileNetworkState,
  type MobileNetworkType,
  type ResolveEndpointOptions,
  type ResolvedEndpoint,
  type StoredPairedHost,
} from './endpointManager';

export type ConnectionPhase =
  | 'unpaired'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'revoked'
  | 'offline';

export type ReconnectMode = 'initial' | 'reconnect' | 'seamless';

export interface ConnectionSnapshot {
  phase: ConnectionPhase;
  host: StoredPairedHost | null;
  activeEndpoint: ResolvedEndpoint | null;
  tier: RemoteCapabilityTier;
  rttMs: number | null;
  lastError: string | null;
  networkOffline: boolean;
  networkType: MobileNetworkType;
  capabilities: RemoteNegotiatedCapabilities;
  initialChatRev: number | null;
  chatRevisionEpoch?: string;
  sessionGraceMs: number;
  connectionEpoch: number;
  lastReconnectMode: ReconnectMode;
  roaming: boolean;
}

export interface RemoteCallOptions {
  connectionEpoch?: number;
  onDispatch?: () => void;
  timeoutMs?: number;
  /** If currently connecting/reconnecting (and OS online), wait up to this many ms before failing. */
  waitForConnectionMs?: number;
}

type EventHandler = (payload: unknown) => void;
type StateListener = (state: ConnectionSnapshot) => void;

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface RemoteClientOptions {
  createWebSocket?: (url: string) => WebSocket;
  resolveEndpoint?: (
    endpoints: readonly RemoteEndpoint[],
    hostId?: string,
    options?: ResolveEndpointOptions,
  ) => Promise<ResolvedEndpoint | null>;
  /** Foreground idle heartbeat interval (ms). Default: 20_000. */
  foregroundHeartbeatMs?: number;
  /** Background idle heartbeat interval (ms). Default: 45_000. */
  backgroundHeartbeatMs?: number;
  /** Pong timeout (ms) after sending an idle ping. Default: 5_000. */
  pongTimeoutMs?: number;
  /** Connect + E2EE handshake timeout (ms). Default: 6_000. */
  handshakeTimeoutMs?: number;
  /** Debounce window (ms) for rapid Android Wi-Fi/5G network flaps. Default: 350. */
  networkDebounceMs?: number;
  /** Delay (ms) before pausing connection in background when keepAliveEnabled is false. Default: 10_000. */
  backgroundPauseDelayMs?: number;
  /** Base reconnect delay (ms). Default: 1_000. */
  baseReconnectDelayMs?: number;
}

const CLIENT_OFFERED_CAPABILITIES: RemoteNegotiatedCapabilities = {
  chatDelta: true,
  messageReactions: true,
  snapshotRevision: true,
  idempotentSend: true,
};

const RELAY_CLOSE_HOST_RECONNECTING = 4410;
const DEFAULT_FG_HEARTBEAT_MS = 20_000;
const DEFAULT_BG_HEARTBEAT_MS = 45_000;
const DEFAULT_PONG_TIMEOUT_MS = 5_000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 6_000;
const DEFAULT_NETWORK_DEBOUNCE_MS = 350;
const DEFAULT_BG_PAUSE_DELAY_MS = 10_000;
const DEFAULT_BASE_RECONNECT_MS = 1_000;
const DEFAULT_MAX_FG_RECONNECT_MS = 30_000;
const DEFAULT_MAX_BG_RECONNECT_MS = 60_000;

/**
 * Mobile-side E2EE WebSocket + HTTP transport bridge for Buddy Android.
 *
 * Resilience & efficiency features:
 * - Mutual ECDSA auth + ephemeral ECDH AES-256-GCM encryption with capability negotiation
 * - Activity-aware foreground/background heartbeat (0 extra pings while data flows) + explicit pong timeout
 * - Foreground resume fast-probe (`2.5s`) to kill half-open zombie TCP sockets instantly
 * - Network-type-aware routing (`cellular` skips LAN probes in 0ms; Wi-Fi uses Happy Eyeballs)
 * - Network-gated jittered exponential backoff (0 wakeups/traffic while offline)
 * - Make-before-Break seamless Relay -> LAN upgrade when returning to home Wi-Fi
 */
export class RemoteOpcBridge {
  private host: StoredPairedHost | null = null;
  private identity: MobileDeviceIdentity | null = null;
  private activeEndpoint: ResolvedEndpoint | null = null;
  private ws: WebSocket | null = null;
  private keys: DirectionalSessionKeys | null = null;
  private httpToken: string | null = null;
  private nextSendSeq = 1;
  private expectedRecvSeq = 1;
  private sendChain: Promise<void> = Promise.resolve();
  private phase: ConnectionPhase = 'unpaired';
  private tier: RemoteCapabilityTier = 'standard';
  private rttMs: number | null = null;
  private lastError: string | null = null;
  private capabilities: RemoteNegotiatedCapabilities = {};
  private initialChatRev: number | null = null;
  private chatRevisionEpoch: string | undefined;
  private sessionGraceMs = 10_000;
  private connectionEpoch = 0;
  private lastReconnectMode: ReconnectMode = 'initial';
  private hasConnectedOnce = false;
  private roaming = false;

  private stopped = true;
  private pausedForBackground = false;
  private appForeground = true;
  private keepAliveEnabled = true;
  private networkOffline = false;
  private networkType: MobileNetworkType = 'unknown';

  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  /** 正在进行的保活探测：发消息等写操作先等它出结果，避免写进半开 socket。 */
  private probePromise: Promise<boolean> | null = null;
  private probeResolver: ((alive: boolean) => void) | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private networkDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private backgroundPauseTimer: ReturnType<typeof setTimeout> | null = null;
  private lastInboundAt = 0;
  private openGeneration = 0;
  private resolvingGeneration: number | null = null;
  private upgradeInFlight = false;
  private rpcSeq = 0;

  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly eventListeners = new Map<RemoteEventTopic, Set<EventHandler>>();
  private readonly stateListeners = new Set<StateListener>();

  private readonly fgHeartbeatMs: number;
  private readonly bgHeartbeatMs: number;
  private readonly pongTimeoutMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly networkDebounceMs: number;
  private readonly backgroundPauseDelayMs: number;
  private readonly baseReconnectDelayMs: number;

  constructor(private readonly options: RemoteClientOptions = {}) {
    this.fgHeartbeatMs = options.foregroundHeartbeatMs ?? DEFAULT_FG_HEARTBEAT_MS;
    this.bgHeartbeatMs = options.backgroundHeartbeatMs ?? DEFAULT_BG_HEARTBEAT_MS;
    this.pongTimeoutMs = options.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.networkDebounceMs = options.networkDebounceMs ?? DEFAULT_NETWORK_DEBOUNCE_MS;
    this.backgroundPauseDelayMs = options.backgroundPauseDelayMs ?? DEFAULT_BG_PAUSE_DELAY_MS;
    this.baseReconnectDelayMs = options.baseReconnectDelayMs ?? DEFAULT_BASE_RECONNECT_MS;
  }

  getState(): ConnectionSnapshot {
    return {
      phase: this.phase,
      host: this.host,
      activeEndpoint: this.activeEndpoint,
      tier: this.tier,
      rttMs: this.rttMs,
      lastError: this.lastError,
      networkOffline: this.networkOffline,
      networkType: this.networkType,
      capabilities: this.capabilities,
      initialChatRev: this.initialChatRev,
      chatRevisionEpoch: this.chatRevisionEpoch,
      sessionGraceMs: this.sessionGraceMs,
      connectionEpoch: this.connectionEpoch,
      lastReconnectMode: this.lastReconnectMode,
      roaming: this.roaming,
    };
  }

  subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  on<T = unknown>(topic: RemoteEventTopic, listener: (payload: T) => void): () => void {
    let set = this.eventListeners.get(topic);
    if (!set) {
      set = new Set();
      this.eventListeners.set(topic, set);
    }
    const wrapped = listener as EventHandler;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  async pairWithHost(input: {
    manualEndpointUrl: string;
    manualCode: string;
    deviceName: string;
    platform: RemoteClientPlatform;
  }): Promise<StoredPairedHost> {
    const identity = await getOrCreateDeviceIdentity(input.deviceName);
    this.identity = identity;

    const preferredUrl = serverOrigin(input.manualEndpointUrl);
    const endpoints: RemoteEndpoint[] = [{ kind: 'custom', url: preferredUrl }];
    const resolveFn = this.options.resolveEndpoint ?? resolveBestEndpoint;
    const resolved = await resolveFn(endpoints, undefined, {
      networkType: this.networkType,
      directTimeoutMs: 5000,
    });
    const pairHttpBase = resolved?.httpBaseUrl;
    if (!pairHttpBase) {
      throw new Error('无法连接服务器，请检查地址、端口和 Tailscale 或局域网连接。');
    }

    const response = await fetch(`${pairHttpBase}/api/pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manualCode: input.manualCode.trim(),
        deviceId: identity.deviceId,
        deviceName: input.deviceName.trim() || identity.deviceName,
        platform: input.platform,
        signPubB64: identity.signKeyPair.publicKeyB64,
      }),
    });
    const json = (await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))) as {
      ok?: boolean;
      error?: string;
      hostId?: string;
      hostName?: string;
      hostSignPub?: string;
      device?: { tier?: RemoteCapabilityTier };
      endpoints?: RemoteEndpoint[];
    };
    if (!response.ok || !json.ok || !json.hostId || !json.hostSignPub) {
      throw new Error(json.error || `配对失败（HTTP ${response.status}）`);
    }
    const mergedEndpoints = mergeEndpoints(json.endpoints ?? [], endpoints);

    const paired: StoredPairedHost = {
      hostId: json.hostId,
      preferredUrl,
      hostName: json.hostName || 'Buddy Server',
      hostSignPub: json.hostSignPub,
      tier: normalizeCapabilityTier(json.device?.tier),
      endpoints: mergedEndpoints,
      pairedAt: Date.now(),
    };
    savePairedHost(paired);
    await this.connect(paired, identity);
    return paired;
  }

  async connect(host: StoredPairedHost, existingIdentity?: MobileDeviceIdentity): Promise<void> {
    this.host = host;
    this.tier = normalizeCapabilityTier(host.tier);
    this.identity = existingIdentity ?? (await getOrCreateDeviceIdentity());
    this.stopped = false;
    this.pausedForBackground = false;
    this.hasConnectedOnce = false;
    this.reconnectAttempt = 0;
    this.clearTimers();
    this.closeSocketOnly();
    await this.openConnection();
  }

  async reconnectNow(): Promise<void> {
    if (!this.host || this.stopped) return;
    this.openGeneration += 1;
    this.pausedForBackground = false;
    this.clearReconnectTimer();
    this.clearSocketTimers();
    this.closeSocketOnly();
    this.reconnectAttempt = 0;
    if (this.networkOffline) {
      this.setPhase('reconnecting', '网络已断开，恢复后自动重连');
      return;
    }
    await this.openConnection();
  }

  /**
   * Sends a lightweight liveness ping on an apparently-connected socket (e.g. after returning
   * from Android background / Doze). If no inbound frame arrives within `timeoutMs`, immediately
   * treats the socket as half-open and triggers a fast reconnect.
   *
   * 同时在返回的 Promise 上给出探测结果：正在探测时，`call()` 会先等它，不再把 RPC 写进死连接。
   */
  probeConnection(timeoutMs = 2_500): Promise<boolean> {
    const ws = this.ws;
    if (this.phase !== 'connected' || !ws || !this.keys || ws.readyState !== 1) {
      if (this.phase === 'connected') this.ensureConnection();
      return Promise.resolve(false);
    }
    if (this.probePromise) return this.probePromise;
    this.clearPongTimer();
    const promise = new Promise<boolean>((resolve) => {
      this.probeResolver = resolve;
    });
    this.probePromise = promise;
    this.sendEncrypted({ type: 'ping', ts: Date.now() });
    this.probeTimer = setTimeout(() => {
      this.resolveProbe(false);
      if (this.ws === ws && this.phase === 'connected') {
        this.handleDeadSocket(ws, '连接已失效，正在快速重连...');
      }
    }, timeoutMs);
    return promise;
  }

  private resolveProbe(alive: boolean): void {
    if (this.probeTimer !== null) clearTimeout(this.probeTimer);
    this.probeTimer = null;
    const resolve = this.probeResolver;
    this.probeResolver = null;
    this.probePromise = null;
    if (resolve) resolve(alive);
  }

  /** Updates OS network reachability & transport (`wifi` / `cellular` / `none`) with flap debouncing. */
  setNetworkStatus(status: MobileNetworkState): void {
    const prevOffline = this.networkOffline;
    const prevType = this.networkType;
    this.networkOffline = !status.connected;
    this.networkType = status.connected ? status.connectionType : 'none';

    if (this.networkDebounceTimer) {
      clearTimeout(this.networkDebounceTimer);
      this.networkDebounceTimer = null;
    }

    if (!status.connected) {
      // Gate reconnect retries completely while offline: zero battery/CPU/radio drain.
      this.clearReconnectTimer();
      if (this.host && !this.stopped) {
        this.openGeneration += 1;
        this.clearSocketTimers();
        this.closeSocketOnly();
        this.setPhase('reconnecting', '网络已断开，恢复后自动重连');
        return;
      }
      this.emitState();
      return;
    }

    this.emitState();
    if (!this.host || this.stopped || this.pausedForBackground) return;

    const trigger = () => {
      this.networkDebounceTimer = null;
      if (!this.host || this.stopped || this.pausedForBackground || this.networkOffline) return;

      if (!this.isSocketReady()) {
        this.ensureConnection();
        return;
      }

      const activeKind = this.activeEndpoint?.endpoint.kind;
      // Walking off home Wi-Fi onto cellular while on a LAN socket: LAN is guaranteed dead -> 0ms Relay switch.
      if (activeKind === 'lan' && this.networkType === 'cellular') {
        void this.reconnectNow();
        return;
      }

      // Returning home onto Wi-Fi while on Relay: try Make-before-Break LAN upgrade without dropping Relay.
      if (activeKind === 'relay' && this.networkType === 'wifi' && this.appForeground && (prevOffline || prevType !== this.networkType)) {
        void this.attemptSeamlessLanUpgrade();
        return;
      }

      // Interface changed (e.g. Wi-Fi <-> 5G while already on Relay): fast-probe old socket in <= 1.8s.
      if (prevOffline || prevType !== this.networkType) {
        this.probeConnection(1_800);
      }
    };

    // Recovering from offline -> online acts immediately; rapid online interface flaps are debounced.
    const delayMs = prevOffline || this.networkDebounceMs <= 0 ? 0 : this.networkDebounceMs;
    if (delayMs === 0) {
      trigger();
    } else {
      this.networkDebounceTimer = setTimeout(trigger, delayMs);
    }
  }

  /** Synchronizes Android foreground/background state & keepAlive preference to tune heartbeats and sleep. */
  setAppLifecycle(isActive: boolean, keepAliveEnabled = this.keepAliveEnabled): void {
    const wasForeground = this.appForeground;
    const changedPreference = this.keepAliveEnabled !== keepAliveEnabled;
    this.appForeground = isActive;
    this.keepAliveEnabled = keepAliveEnabled;
    if (wasForeground === isActive && !changedPreference) return;

    if (this.backgroundPauseTimer) {
      clearTimeout(this.backgroundPauseTimer);
      this.backgroundPauseTimer = null;
    }

    if (!isActive) {
      if (!keepAliveEnabled && this.host && !this.stopped) {
        this.backgroundPauseTimer = setTimeout(() => {
          this.backgroundPauseTimer = null;
          if (!this.appForeground && !this.keepAliveEnabled && !this.stopped) {
            this.pausedForBackground = true;
            this.openGeneration += 1;
            this.clearReconnectTimer();
            this.clearSocketTimers();
            this.closeSocketOnly();
            this.setPhase('reconnecting', null);
          }
        }, this.backgroundPauseDelayMs);
      } else if (this.phase === 'connected' && wasForeground) {
        this.startHeartbeatLoop();
      }
      return;
    }

    if (wasForeground) return;
    this.pausedForBackground = false;
    if (this.networkOffline) return;
    if (this.isSocketReady()) {
      this.startHeartbeatLoop();
      void this.probeConnection();
    } else {
      this.ensureConnection();
    }
  }

  private isSocketReady(): boolean {
    return this.phase === 'connected' && this.ws?.readyState === 1 && Boolean(this.keys);
  }

  ensureConnection(): void {
    if (!this.host || this.stopped || this.networkOffline || this.pausedForBackground || this.isSocketReady()) return;
    if (this.resolvingGeneration === this.openGeneration || this.handshakeTimer !== null) return;
    void this.reconnectNow();
  }

  async changeServerAddress(value: string): Promise<void> {
    const host = this.host;
    if (!host || this.stopped) throw new Error('请先配对服务器。');
    const preferredUrl = serverOrigin(value);
    const endpoint: RemoteEndpoint = { kind: 'custom', url: preferredUrl };
    const resolve = this.options.resolveEndpoint ?? resolveBestEndpoint;
    const result = await resolve([endpoint], host.hostId, { directTimeoutMs: 5000 });
    if (!result) throw new Error('地址不可达或与已配对的服务器不匹配，已保留原地址。');
    if (this.host !== host || this.stopped) throw new Error('连接状态已改变，请重试。');
    this.host = { ...host, preferredUrl, endpoints: mergeEndpoints([endpoint], host.endpoints) };
    savePairedHost(this.host);
    await this.reconnectNow();
  }

  disconnect(nextPhase: ConnectionPhase = 'offline'): void {
    this.stopped = true;
    this.pausedForBackground = false;
    this.openGeneration += 1;
    this.clearTimers();
    this.closeSocketOnly();
    this.activeEndpoint = null;
    this.httpToken = null;
    if (nextPhase === 'unpaired') this.host = null;
    this.setPhase(nextPhase, null);
  }

  async call<T = unknown>(
    method: RemoteMethod,
    params?: unknown,
    timeoutOrOptions: number | RemoteCallOptions = 20_000,
  ): Promise<T> {
    const opts: RemoteCallOptions =
      typeof timeoutOrOptions === 'number' ? { timeoutMs: timeoutOrOptions } : timeoutOrOptions;
    const timeoutMs = opts.timeoutMs ?? 20_000;
    const waitForConnectionMs = opts.waitForConnectionMs ?? 0;

    // 回到前台正在探活时，先等探测结果：死连接会被立即识别并重连，不会白等 RPC 超时。
    if (this.probePromise) await this.probePromise;

    if (
      !this.isSocketReady() &&
      waitForConnectionMs > 0 &&
      !this.stopped &&
      !this.networkOffline &&
      this.phase !== 'revoked' && this.phase !== 'unpaired'
    ) {
      await this.waitUntilConnected(waitForConnectionMs);
    }

    if (!this.isSocketReady() || this.networkOffline) {
      throw new Error('尚未连接到Buddy 服务器，请检查网络或等待自动重连');
    }
    if (opts.connectionEpoch !== undefined && opts.connectionEpoch !== this.connectionEpoch) {
      throw new Error('连接已切换，旧请求已中断');
    }
    opts.onDispatch?.();
    const id = `m-${++this.rpcSeq}-${Date.now().toString(36)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`远程调用超时：${method}`));
      }, timeoutMs);
      this.pendingRpcs.set(id, {
        timer,
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.sendEncrypted({ type: 'rpc.req', id, method, ...(params !== undefined ? { params } : {}) });
    });
  }

  /** Resolves a gateway-signed relative asset path (`/api/media/...`, `/api/doc/...`) into a full URL. */
  resolveAssetUrl(relativeOrAbsoluteUrl: string): string {
    if (/^https?:\/\//i.test(relativeOrAbsoluteUrl) || relativeOrAbsoluteUrl.startsWith('data:')) {
      return relativeOrAbsoluteUrl;
    }
    const base = this.activeEndpoint?.httpBaseUrl;
    if (!base) return relativeOrAbsoluteUrl;
    const normalized = relativeOrAbsoluteUrl.startsWith('/') ? relativeOrAbsoluteUrl : `/${relativeOrAbsoluteUrl}`;
    return `${base}${normalized}`;
  }

  /** Waits briefly for the WebSocket session to reach `connected` (e.g. after returning from Android file picker). */
  async waitUntilConnected(timeoutMs = 8_000): Promise<void> {
    if (this.isSocketReady() && !this.networkOffline) return;
    if (this.phase === 'unpaired' || this.phase === 'revoked') {
      throw new Error(this.lastError || '设备未连接，请重新配对');
    }
    this.ensureConnection();
    const deadline = Date.now() + timeoutMs;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        unsub();
        if (err) reject(err);
        else resolve();
      };
      const listener = (snap: ConnectionSnapshot) => {
        if (this.isSocketReady() && !snap.networkOffline) {
          finish();
        } else if (snap.phase === 'revoked' || snap.phase === 'unpaired') {
          finish(new Error(snap.lastError || '设备未连接，请重新配对'));
        }
      };
      this.stateListeners.add(listener);
      const unsub = () => this.stateListeners.delete(listener);
      timer = setTimeout(() => {
        finish(new Error('与Buddy 服务器 连接尚未恢复，请稍后重试'));
      }, Math.max(200, deadline - Date.now()));
      listener(this.getState());
    });
  }

  /** Uploads a local Android photo/file to desktop Buddy, auto-refreshing tokens or falling back to E2EE RPC. */
  async uploadAttachment(file: File | Blob, fileName: string, mimeType?: string): Promise<ChatAttachmentRef> {
    await this.waitUntilConnected();
    const resolvedName = fileName || 'upload.bin';
    const resolvedMime = mimeType || file.type || 'application/octet-stream';

    const postHttp = async (token: string, base: string) => {
      const res = await fetch(`${base}/api/attachments/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-File-Name': encodeURIComponent(resolvedName),
          'X-File-Mime': resolvedMime,
        },
        body: file,
      });
      const json = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
        ok?: boolean;
        error?: string;
        attachment?: ChatAttachmentRef;
      };
      return { res, json };
    };

    const base = this.activeEndpoint?.httpBaseUrl;
    if (base) {
      if (!this.httpToken) {
        const refreshed = await this.call<{ httpToken: string; expiresAt: number }>('auth.refreshHttpToken');
        this.httpToken = refreshed.httpToken;
      }
      try {
        let { res, json } = await postHttp(this.httpToken, base);
        if (res.status === 401) {
          const refreshed = await this.call<{ httpToken: string; expiresAt: number }>('auth.refreshHttpToken');
          this.httpToken = refreshed.httpToken;
          ({ res, json } = await postHttp(this.httpToken, base));
        }
        if (res.ok && json.ok && json.attachment) {
          return json.attachment;
        }
        const errMsg = json.error || `文件上传失败（HTTP ${res.status}）`;
        if (res.status < 500 && res.status !== 401) {
          throw new Error(errMsg);
        }
        throw new Error(errMsg);
      } catch (err) {
        // Only fall through to E2EE WebSocket upload if HTTP transport itself failed (or stale auth) and size permits.
        const recoverable =
          err instanceof TypeError ||
          (err instanceof Error && /Failed to fetch|NetworkError|Load failed|HTTP 401|HTTP 5\d\d|未授权/i.test(err.message));
        if (!recoverable || file.size > 12 * 1024 * 1024) {
          throw err;
        }
      }
    }

    const MAX_RPC_UPLOAD_BYTES = 12 * 1024 * 1024;
    if (file.size > MAX_RPC_UPLOAD_BYTES) {
      throw new Error('中继/备用通道单文件上限为 12 MB，请压缩后或在局域网直连下上传');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dataBase64 = encodeBytesToBase64(bytes);
    const rpcRes = await this.call<{ ok: boolean; attachment?: ChatAttachmentRef }>(
      'attachments.upload',
      { name: resolvedName, mimeType: resolvedMime, dataBase64 },
      45_000,
    );
    if (!rpcRes.ok || !rpcRes.attachment) {
      throw new Error('文件上传失败');
    }
    return rpcRes.attachment;
  }

  /**
   * Make-before-Break seamless upgrade from Relay -> LAN when returning to home Wi-Fi.
   * Keeps the existing Relay socket completely alive during probing & E2EE handshake;
   * only swaps atomically after the LAN connection passes mutual authentication.
   */
  async attemptSeamlessLanUpgrade(): Promise<boolean> {
    if (
      this.upgradeInFlight ||
      this.stopped ||
      this.pausedForBackground ||
      this.networkOffline ||
      this.phase !== 'connected' ||
      this.activeEndpoint?.endpoint.kind !== 'relay' ||
      !this.host ||
      !this.identity
    ) {
      return false;
    }

    const host = this.host;
    const identity = this.identity;
    this.upgradeInFlight = true;
    this.roaming = true;
    this.emitState();

    try {
      const resolveFn = this.options.resolveEndpoint ?? resolveBestEndpoint;
      const lanResolved = await resolveFn(host.endpoints, host.hostId, {
        networkType: 'wifi',
        preferLanOnly: true,
      });
      if (!lanResolved || lanResolved.endpoint.kind !== 'lan') {
        // Foreign Wi-Fi (not home LAN): verify existing Relay socket survived the interface flip.
        this.probeConnection(2_000);
        return false;
      }
      if (this.stopped || this.phase !== 'connected' || this.host?.hostId !== host.hostId) {
        return false;
      }

      const createWs = this.options.createWebSocket ?? ((url: string) => new globalThis.WebSocket(url));
      const standbyWs = createWs(lanResolved.wsUrl);

      const result = await new Promise<{
        keys: DirectionalSessionKeys;
        httpToken: string;
        tier: RemoteCapabilityTier;
        capabilities: RemoteNegotiatedCapabilities;
        chatRev: number | null;
        chatRevisionEpoch?: string;
        sessionGraceMs: number;
        endpoints?: RemoteEndpoint[];
      } | null>((resolve) => {
        let settled = false;
        let promoted = false;
        let clientEcdhPromise: ReturnType<typeof generateEcdhKeyPair> | null = null;
        let challengeState: {
          nonceB64: string;
          hostId: string;
          hostEcdhPub: string;
          clientEcdhPub: string;
          clientPrivateKey: CryptoKey;
        } | null = null;
        let recvChain: Promise<void> = Promise.resolve();
        const bufferedPostAuthRaw: string[] = [];

        const finish = (
          payload: {
            keys: DirectionalSessionKeys;
            httpToken: string;
            tier: RemoteCapabilityTier;
            capabilities: RemoteNegotiatedCapabilities;
            chatRev: number | null;
            chatRevisionEpoch?: string;
            sessionGraceMs: number;
            endpoints?: RemoteEndpoint[];
          } | null,
        ) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!payload) {
            try {
              standbyWs.close();
            } catch {
              // Ignore.
            }
          }
          resolve(payload);
        };

        const timer = setTimeout(() => finish(null), Math.min(this.handshakeTimeoutMs, 5_000));

        const processEncrypted = async (raw: string) => {
          const wire = JSON.parse(raw) as RemoteWireMessage;
          if (wire.type === 'enc' && this.keys && this.ws === standbyWs) {
            const frame = await decryptRemoteFrame(this.keys, 's2c', this.expectedRecvSeq, wire as EncryptedEnvelope);
            if (this.ws !== standbyWs) return;
            this.lastInboundAt = Date.now();
            this.clearPongTimer();
            this.resolveProbe(true);
            this.expectedRecvSeq = wire.seq + 1;
            this.handleDecryptedFrame(frame);
          }
        };

        standbyWs.addEventListener('message', (event) => {
          const raw = String(event.data ?? '');
          if (promoted) {
            if (this.ws !== standbyWs) return;
            recvChain = recvChain
              .then(() => processEncrypted(raw))
              .catch((error) => console.warn('[mobile:bridge] upgraded socket message error', error));
            return;
          }
          if (settled) {
            bufferedPostAuthRaw.push(raw);
            return;
          }
          recvChain = recvChain
            .then(async () => {
              const wire = JSON.parse(raw) as RemoteWireMessage;
              if (wire.type === 'auth.challenge') {
                if (wire.hostId !== host.hostId || wire.hostSignPub !== host.hostSignPub) {
                  finish(null);
                  return;
                }
                clientEcdhPromise ??= generateEcdhKeyPair();
                const ecdh = await clientEcdhPromise;
                const sig = await signText(
                  identity.signKeyPair.privateKeyJwk,
                  buildClientAuthTranscript({
                    nonceB64: wire.nonceB64,
                    hostId: wire.hostId,
                    clientEcdhPub: ecdh.publicKeyB64,
                    hostEcdhPub: wire.hostEcdhPub,
                  }),
                );
                challengeState = {
                  nonceB64: wire.nonceB64,
                  hostId: wire.hostId,
                  hostEcdhPub: wire.hostEcdhPub,
                  clientEcdhPub: ecdh.publicKeyB64,
                  clientPrivateKey: ecdh.keyPair.privateKey,
                };
                if (!settled && standbyWs.readyState === 1) {
                  standbyWs.send(
                    JSON.stringify({
                      type: 'auth.response',
                      deviceId: identity.deviceId,
                      clientEcdhPub: ecdh.publicKeyB64,
                      signatureB64: sig,
                      capabilities: CLIENT_OFFERED_CAPABILITIES,
                    } satisfies RemoteWireMessage),
                  );
                }
                return;
              }
              if (wire.type === 'auth.ok') {
                if (!challengeState) {
                  finish(null);
                  return;
                }
                const hostValid = await verifyTextSignature(
                  host.hostSignPub,
                  buildHostAuthTranscript({
                    nonceB64: challengeState.nonceB64,
                    deviceId: identity.deviceId,
                    clientEcdhPub: challengeState.clientEcdhPub,
                    hostEcdhPub: challengeState.hostEcdhPub,
                  }),
                  wire.hostSignatureB64,
                );
                if (!hostValid) {
                  finish(null);
                  return;
                }
                const derivedKeys = await deriveDirectionalSessionKeys({
                  ownPrivateKey: challengeState.clientPrivateKey,
                  peerPublicKeyB64: challengeState.hostEcdhPub,
                  saltText: buildSessionSalt({
                    nonceB64: challengeState.nonceB64,
                    hostId: challengeState.hostId,
                    deviceId: identity.deviceId,
                    clientEcdhPub: challengeState.clientEcdhPub,
                    hostEcdhPub: challengeState.hostEcdhPub,
                  }),
                });
                finish({
                  keys: derivedKeys,
                  httpToken: wire.httpToken,
                  tier: wire.tier,
                  capabilities: wire.capabilities ?? {},
                  chatRev: typeof wire.chatRev === 'number' ? wire.chatRev : null,
                  chatRevisionEpoch: typeof wire.chatRevisionEpoch === 'string' ? wire.chatRevisionEpoch : undefined,
                  sessionGraceMs: typeof wire.sessionGraceMs === 'number' ? wire.sessionGraceMs : 10_000,
                  endpoints: wire.endpoints,
                });
                return;
              }
              if (wire.type === 'auth.error') {
                finish(null);
              }
            })
            .catch(() => finish(null));
        });

        standbyWs.addEventListener('error', () => {
          if (!promoted) finish(null);
        });

        standbyWs.addEventListener('close', (closeEvent) => {
          if (!promoted) {
            finish(null);
            return;
          }
          this.handleActiveSocketClose(standbyWs, closeEvent);
        });

        // Attach promotion callback on the socket instance so the outer promise can atomically activate it.
        (standbyWs as unknown as { __promote?: () => void }).__promote = () => {
          promoted = true;
          for (const raw of bufferedPostAuthRaw.splice(0)) {
            recvChain = recvChain
              .then(() => processEncrypted(raw))
              .catch((error) => console.warn('[mobile:bridge] upgraded socket buffered error', error));
          }
        };
      });

      if (!result) return false;

      // Let any in-flight RPCs on the old Relay socket finish cleanly (up to 1.2s) before swapping.
      if (this.pendingRpcs.size > 0) {
        const drainDeadline = Date.now() + 1_200;
        while (this.pendingRpcs.size > 0 && Date.now() < drainDeadline) {
          await new Promise((r) => setTimeout(r, 40));
        }
      }

      if (this.stopped || this.networkOffline || this.pausedForBackground || !this.isSocketReady() || this.activeEndpoint?.endpoint.kind !== 'relay' || this.host?.hostId !== host.hostId) {
        try {
          standbyWs.close();
        } catch {
          // Ignore.
        }
        return false;
      }

      const oldWs = this.ws;
      this.resolveProbe(false);
      this.rejectAllPending(new Error('连接已切换，旧请求已中断'));
      this.ws = standbyWs;
      this.keys = result.keys;
      this.httpToken = result.httpToken;
      this.tier = result.tier;
      this.capabilities = result.capabilities;
      this.initialChatRev = result.chatRev;
      this.chatRevisionEpoch = result.chatRevisionEpoch;
      this.sessionGraceMs = result.sessionGraceMs;
      this.activeEndpoint = lanResolved;
      this.rttMs = lanResolved.latencyMs || this.rttMs;
      this.nextSendSeq = 1;
      this.expectedRecvSeq = 1;
      this.sendChain = Promise.resolve();
      this.lastInboundAt = Date.now();
      this.clearPongTimer();
      this.lastReconnectMode = 'seamless';
      this.connectionEpoch += 1;
      this.hasConnectedOnce = true;

      if (Array.isArray(result.endpoints) && result.endpoints.length > 0) {
        this.syncHostEndpoints(result.endpoints);
      }

      (standbyWs as unknown as { __promote?: () => void }).__promote?.();
      this.startHeartbeatLoop();

      if (oldWs && oldWs !== standbyWs) {
        try {
          oldWs.close(1000, 'upgraded_to_lan');
        } catch {
          // Ignore.
        }
      }
      this.emitState();
      return true;
    } catch {
      return false;
    } finally {
      this.upgradeInFlight = false;
      this.roaming = false;
      this.emitState();
    }
  }

  // ── Internal connection lifecycle ───────────────────────────────────────

  private async openConnection(): Promise<void> {
    if (this.stopped || this.pausedForBackground || !this.host || !this.identity) return;
    if (this.networkOffline) {
      this.setPhase('reconnecting', '网络已断开，恢复后自动重连');
      return;
    }
    const gen = ++this.openGeneration;
    this.resolvingGeneration = gen;
    const host = this.host;
    const identity = this.identity;
    this.setPhase(this.reconnectAttempt > 0 || this.hasConnectedOnce ? 'reconnecting' : 'connecting', null);

    const resolveFn = this.options.resolveEndpoint ?? resolveBestEndpoint;
    let resolved: ResolvedEndpoint | null = null;
    try {
      resolved = await resolveFn(host.endpoints, host.hostId, {
        preferredUrl: host.preferredUrl,
        networkType: this.networkType,
      });
    } catch {
      // 地址探测异常与地址不可达走同一重试流程。
    } finally {
      if (this.resolvingGeneration === gen) this.resolvingGeneration = null;
    }
    if (this.stopped || this.pausedForBackground || this.openGeneration !== gen || this.host?.hostId !== host.hostId) {
      return;
    }
    if (this.networkOffline) {
      this.setPhase('reconnecting', '网络已断开，恢复后自动重连');
      return;
    }
    if (!resolved) {
      this.setPhase('reconnecting', '无法连接 Buddy 服务器，请检查地址和网络。');
      this.scheduleReconnect(false);
      return;
    }

    this.activeEndpoint = resolved;
    const createWs = this.options.createWebSocket ?? ((url: string) => new globalThis.WebSocket(url));
    let ws: WebSocket;
    try {
      ws = createWs(resolved.wsUrl);
    } catch (error) {
      this.setPhase('reconnecting', error instanceof Error ? error.message : String(error));
      this.scheduleReconnect(false);
      return;
    }

    this.ws = ws;
    this.keys = null;
    this.httpToken = null;
    this.nextSendSeq = 1;
    this.expectedRecvSeq = 1;
    this.sendChain = Promise.resolve();
    this.lastInboundAt = Date.now();
    this.clearSocketTimers();

    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      if (this.ws === ws && this.phase !== 'connected') {
        this.handleDeadSocket(ws, '连接握手超时，正在自动重连...');
      }
    }, this.handshakeTimeoutMs);

    let clientEcdhPromise: ReturnType<typeof generateEcdhKeyPair> | null = null;
    let challengeState: {
      nonceB64: string;
      hostId: string;
      hostEcdhPub: string;
      clientEcdhPub: string;
      clientPrivateKey: CryptoKey;
    } | null = null;
    let recvChain: Promise<void> = Promise.resolve();

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.setPhase('authenticating', null);
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      const raw = String(event.data ?? '');
      recvChain = recvChain
        .then(async () => {
          if (this.ws !== ws) return;
          const wire = JSON.parse(raw) as RemoteWireMessage;
          if (wire.type === 'auth.challenge') {
            if (wire.hostId !== host.hostId || wire.hostSignPub !== host.hostSignPub) {
              ws.close(4001, 'host_identity_mismatch');
              this.setPhase('offline', '主机公钥校验失败，连接已中断');
              return;
            }
            clientEcdhPromise ??= generateEcdhKeyPair();
            const ecdh = await clientEcdhPromise;
            const sig = await signText(
              identity.signKeyPair.privateKeyJwk,
              buildClientAuthTranscript({
                nonceB64: wire.nonceB64,
                hostId: wire.hostId,
                clientEcdhPub: ecdh.publicKeyB64,
                hostEcdhPub: wire.hostEcdhPub,
              }),
            );
            challengeState = {
              nonceB64: wire.nonceB64,
              hostId: wire.hostId,
              hostEcdhPub: wire.hostEcdhPub,
              clientEcdhPub: ecdh.publicKeyB64,
              clientPrivateKey: ecdh.keyPair.privateKey,
            };
            if (this.ws === ws && ws.readyState === 1) {
              ws.send(
                JSON.stringify({
                  type: 'auth.response',
                  deviceId: identity.deviceId,
                  clientEcdhPub: ecdh.publicKeyB64,
                  signatureB64: sig,
                  capabilities: CLIENT_OFFERED_CAPABILITIES,
                } satisfies RemoteWireMessage),
              );
            }
            return;
          }

          if (wire.type === 'auth.ok') {
            if (!challengeState) {
              ws.close(4001, 'unexpected_auth_ok');
              return;
            }
            const hostValid = await verifyTextSignature(
              host.hostSignPub,
              buildHostAuthTranscript({
                nonceB64: challengeState.nonceB64,
                deviceId: identity.deviceId,
                clientEcdhPub: challengeState.clientEcdhPub,
                hostEcdhPub: challengeState.hostEcdhPub,
              }),
              wire.hostSignatureB64,
            );
            if (this.ws !== ws) return;
            if (!hostValid) {
              ws.close(4001, 'bad_host_signature');
              this.setPhase('offline', '服务器双向签名验证失败');
              return;
            }

            const keys = await deriveDirectionalSessionKeys({
              ownPrivateKey: challengeState.clientPrivateKey,
              peerPublicKeyB64: challengeState.hostEcdhPub,
              saltText: buildSessionSalt({
                nonceB64: challengeState.nonceB64,
                hostId: challengeState.hostId,
                deviceId: identity.deviceId,
                clientEcdhPub: challengeState.clientEcdhPub,
                hostEcdhPub: challengeState.hostEcdhPub,
              }),
            });
            if (this.ws !== ws) return;
            this.keys = keys;
            if (this.handshakeTimer) {
              clearTimeout(this.handshakeTimer);
              this.handshakeTimer = null;
            }
            this.httpToken = wire.httpToken;
            this.tier = normalizeCapabilityTier(wire.tier);
            this.capabilities = wire.capabilities ?? {};
            this.initialChatRev = typeof wire.chatRev === 'number' ? wire.chatRev : null;
            this.chatRevisionEpoch = typeof wire.chatRevisionEpoch === 'string' ? wire.chatRevisionEpoch : undefined;
            this.sessionGraceMs = typeof wire.sessionGraceMs === 'number' ? wire.sessionGraceMs : 10_000;
            this.reconnectAttempt = 0;
            this.rttMs = resolved.latencyMs || this.rttMs;
            this.lastInboundAt = Date.now();
            this.lastReconnectMode = this.hasConnectedOnce ? 'reconnect' : 'initial';
            this.hasConnectedOnce = true;
            this.connectionEpoch += 1;

            if (this.host && this.host.tier !== wire.tier) {
              this.host = { ...this.host, tier: wire.tier };
              savePairedHost(this.host);
            }
            if (Array.isArray(wire.endpoints) && wire.endpoints.length > 0) {
              this.syncHostEndpoints(wire.endpoints);
            }
            this.setPhase('connected', null);
            this.startHeartbeatLoop();
            return;
          }

          if (wire.type === 'auth.error') {
            if (wire.code === 'DEVICE_REVOKED') {
              this.stopped = true;
              this.clearTimers();
              this.setPhase('revoked', wire.message || '此设备已被服务器移除');
              ws.close(4003, 'revoked');
              return;
            }
            this.setPhase('reconnecting', wire.message || '认证失败');
            ws.close();
            return;
          }

          if (wire.type === 'enc' && this.keys) {
            const frame = await decryptRemoteFrame(this.keys, 's2c', this.expectedRecvSeq, wire as EncryptedEnvelope);
            if (this.ws !== ws) return;
            this.lastInboundAt = Date.now();
            this.clearPongTimer();
            this.resolveProbe(true);
            this.expectedRecvSeq = wire.seq + 1;
            this.handleDecryptedFrame(frame);
          }
        })
        .catch((error) => {
          console.warn('[mobile:bridge] message error', error);
        });
    });

    ws.addEventListener('close', (closeEvent) => {
      this.handleActiveSocketClose(ws, closeEvent);
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.lastError = '连接服务器失败';
    });
  }

  private handleActiveSocketClose(ws: WebSocket, closeEvent: CloseEvent): void {
    if (this.ws !== ws) return;
    this.ws = null;
    this.keys = null;
    this.resolveProbe(false);
    this.clearSocketTimers();
    this.rejectAllPending(new Error('与Buddy 服务器 的连接已中断'));
    if (closeEvent.code === 4003) {
      this.stopped = true;
      this.setPhase('revoked', '该设备已被服务器移除，请重新配对');
      return;
    }
    if (!this.stopped && !this.pausedForBackground) {
      const fastHostRecover = closeEvent.code === RELAY_CLOSE_HOST_RECONNECTING;
      const errText = this.networkOffline
        ? '网络已断开，恢复后自动重连'
        : fastHostRecover
          ? '桌面端网络闪断，正在快速重连...'
          : this.lastError || '连接中断，正在自动重连...';
      this.setPhase('reconnecting', errText);
      this.scheduleReconnect(fastHostRecover);
    }
  }

  private handleDeadSocket(ws: WebSocket, reason: string): void {
    if (this.ws !== ws) return;
    this.resolveProbe(false);
    this.ws = null;
    this.keys = null;
    this.clearSocketTimers();
    this.rejectAllPending(new Error(reason));
    try {
      ws.close();
    } catch {
      // Ignore close errors.
    }
    if (!this.stopped && !this.pausedForBackground) {
      this.setPhase('reconnecting', this.networkOffline ? '网络已断开，恢复后自动重连' : reason);
      if (!this.networkOffline) {
        this.reconnectAttempt = 0;
        void this.openConnection();
      }
    }
  }

  private handleDecryptedFrame(frame: RemoteFrame): void {
    if (frame.type === 'pong') {
      this.rttMs = Math.max(1, Date.now() - frame.ts);
      this.emitState();
      return;
    }
    if (frame.type === 'rpc.res') {
      const waiter = this.pendingRpcs.get(frame.id);
      if (!waiter) return;
      this.pendingRpcs.delete(frame.id);
      if (frame.ok) waiter.resolve(frame.result);
      else waiter.reject(new Error(frame.error.message));
      return;
    }
    if (frame.type === 'event') {
      if (frame.topic === 'host:endpoints') {
        const payload = frame.payload as { endpoints?: unknown } | null;
        if (payload && Array.isArray(payload.endpoints)) {
          this.syncHostEndpoints(payload.endpoints);
        }
      }
      const listeners = this.eventListeners.get(frame.topic);
      if (!listeners) return;
      for (const listener of listeners) {
        try {
          listener(frame.payload);
        } catch (error) {
          console.warn('[mobile:bridge] listener failed', error);
        }
      }
    }
  }

  private sendEncrypted(frame: RemoteFrame): void {
    const ws = this.ws;
    const keys = this.keys;
    if (!ws || !keys || ws.readyState !== 1) return;
    const seq = this.nextSendSeq++;
    this.sendChain = this.sendChain
      .then(async () => {
        if (this.ws !== ws || ws.readyState !== 1) return;
        const envelope = await encryptRemoteFrame(keys, 'c2s', seq, frame);
        if (this.ws === ws && ws.readyState === 1) {
          ws.send(JSON.stringify(envelope));
        }
      })
      .catch((error) => {
        console.warn('[mobile:bridge] encrypt send error', error);
      });
  }

  private startHeartbeatLoop(): void {
    this.clearHeartbeatTimers();
    const idleIntervalMs = this.appForeground ? this.fgHeartbeatMs : this.bgHeartbeatMs;
    const checkPeriodMs = Math.max(25, Math.min(5_000, Math.floor(idleIntervalMs / 2) || idleIntervalMs));
    this.heartbeatTimer = setInterval(() => {
      const ws = this.ws;
      if (this.phase !== 'connected' || !ws || !this.keys || ws.readyState !== 1) return;
      if (this.pongTimer || this.probePromise) return;
      const idleMs = Date.now() - this.lastInboundAt;
      const threshold = this.appForeground ? this.fgHeartbeatMs : this.bgHeartbeatMs;
      if (idleMs < threshold) return;
      this.sendEncrypted({ type: 'ping', ts: Date.now() });
      this.pongTimer = setTimeout(() => {
        this.pongTimer = null;
        if (this.ws === ws && this.phase === 'connected') {
          this.handleDeadSocket(ws, '连接心跳超时，正在重连...');
        }
      }, this.pongTimeoutMs);
    }, checkPeriodMs);
  }

  private scheduleReconnect(fastHostRecover = false): void {
    if (this.stopped || this.pausedForBackground || this.networkOffline || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    const maxDelay = this.appForeground ? DEFAULT_MAX_FG_RECONNECT_MS : DEFAULT_MAX_BG_RECONNECT_MS;
    const rawDelay = fastHostRecover && this.reconnectAttempt <= 3
      ? 800
      : Math.min(maxDelay, this.baseReconnectDelayMs * 2 ** Math.min(5, this.reconnectAttempt - 1));
    // ±20% random jitter avoids synchronized thundering-herd retries.
    const jitter = rawDelay * 0.2 * (Math.random() * 2 - 1);
    const delayMs = Math.max(50, Math.round(rawDelay + jitter));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openConnection();
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearPongTimer(): void {
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearHeartbeatTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.clearPongTimer();
  }

  private clearSocketTimers(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    this.clearHeartbeatTimers();
  }

  private clearTimers(): void {
    this.clearReconnectTimer();
    this.clearSocketTimers();
    if (this.networkDebounceTimer) {
      clearTimeout(this.networkDebounceTimer);
      this.networkDebounceTimer = null;
    }
    if (this.backgroundPauseTimer) {
      clearTimeout(this.backgroundPauseTimer);
      this.backgroundPauseTimer = null;
    }
  }

  private closeSocketOnly(): void {
    this.resolveProbe(false);
    const ws = this.ws;
    this.ws = null;
    this.keys = null;
    this.rejectAllPending(new Error('与 Buddy 服务器的连接已断开'));
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore.
      }
    }
  }

  private rejectAllPending(error: Error): void {
    for (const waiter of this.pendingRpcs.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pendingRpcs.clear();
  }

  private syncHostEndpoints(rawEndpoints: readonly unknown[]): void {
    if (!this.host) return;
    const valid = rawEndpoints.filter((ep): ep is RemoteEndpoint => {
      if (!ep || typeof ep !== 'object') return false;
      const candidate = ep as Partial<RemoteEndpoint>;
      if (candidate.kind === 'lan' || candidate.kind === 'custom') {
        return typeof candidate.url === 'string' && /^https?:\/\//i.test(candidate.url);
      }
      if (candidate.kind === 'relay') {
        return (
          typeof candidate.url === 'string' &&
          /^wss?:\/\//i.test(candidate.url) &&
          typeof candidate.roomId === 'string' &&
          Boolean(candidate.roomId.trim())
        );
      }
      return false;
    });
    if (valid.length === 0) return;
    const url = this.host.preferredUrl;
    const next = mergeEndpoints(valid, url ? [{ kind: 'custom', url }] : []);
    if (JSON.stringify(next) === JSON.stringify(this.host.endpoints)) return;
    this.host = { ...this.host, endpoints: next };
    savePairedHost(this.host);
    this.emitState();
  }

  private setPhase(phase: ConnectionPhase, error: string | null): void {
    this.phase = phase;
    this.lastError = error;
    this.emitState();
  }

  private emitState(): void {
    const snap = this.getState();
    for (const listener of this.stateListeners) {
      listener(snap);
    }
  }
}

function mergeEndpoints(primary: readonly RemoteEndpoint[], extra: readonly RemoteEndpoint[]): RemoteEndpoint[] {
  const seen = new Set<string>();
  const out: RemoteEndpoint[] = [];
  for (const ep of [...primary, ...extra]) {
    const key = ep.kind === 'relay' ? `relay:${ep.url}:${ep.roomId}` : `${ep.kind}:${ep.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ep);
  }
  return out;
}
