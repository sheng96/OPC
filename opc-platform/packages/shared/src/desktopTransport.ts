import type { BuddyAvatarImage } from './buddyAvatar';

/** Configuration-capable business transport: explicitly trusted private desktop devices only. */
export const SYSTEM_NOTIFICATION_EVENT = 'system:notification' as const;
export const DESKTOP_INVOKE_METHOD = 'server.invoke' as const;
export const DESKTOP_EVENT_TOPIC = 'server:event' as const;
export const AVATAR_DESCRIPTION_LIMIT = 500;
export type AvatarGenerationResult =
  | ({ ok: true; staticFallback?: 'video_unconfigured' } & BuddyAvatarImage)
  | { ok: false; error: 'unconfigured' | 'video_unconfigured' | 'processor_unavailable' | 'invalid' | 'failed' | 'animation_failed' | 'superseded' };
export const DESKTOP_BUSINESS_CHANNELS = [
  'desktop:inspect',
  'desktop:show',
  'desktop:hide',
  'desktop:capturePreview',
  'company:get',
  'company:update',
  'chat:getSnapshot',
  'chat:ensureAssistant',
  'chat:markRead',
  'chat:archive',
  'chat:restore',
  'chat:loadOlderMessages',
  'chat:searchMessages',
  'chat:sendMessage',
  'chat:setReaction',
  'chat:getMessages',
  'chat:interrupt',
  'chat:getContextStats',
  'chat:compactContext',
  'chat:resetContext',
  'threads:start',
  'threads:decide',
  'threads:answer',
  'threads:close',
  'threads:list',
  'threads:markRead',
  'work:listTasks',
  'work:subtasks',
  'work:trace',
  'work:createTask',
  'work:runTask',
  'work:abortThread',
  'work:setIssueMeta',
  'work:linkTasks',
  'work:userDecision',
  'router:getTriage',
  'router:setTriage',
  'router:listSchedules',
  'router:listScheduleOccurrences',
  'router:createSchedule',
  'router:updateSchedule',
  'router:cancelSchedule',
  'router:listRealtimeFlows',
  'router:createRealtimeFlow',
  'router:updateRealtimeFlow',
  'router:pauseRealtimeFlow',
  'router:deleteRealtimeFlow',
  'router:testRealtimeFlow',
  'router:listRealtimeFlowTriggers',
  'router:listRealtimeFlowChecks',
  'router:getRealtimeWebhookBaseUrl',
  'models:list',
  'models:getCatalog',
  'models:saveProvider',
  'models:removeProvider',
  'models:setKey',
  'models:test',
  'models:refreshModels',
  'models:addModel',
  'models:supportsOauth',
  'models:getDefaults',
  'models:setDefault',
  'models:importFromPi',
  'models:getCompaction',
  'models:setCompaction',
  'models:setModelContext',
  'models:setModels',
  'models:setModelApi',
  'models:setModelPricing',
  'models:applyBuiltinPricing',
  'models:getThinking',
  'models:setThinking',
  'models:getRouterThinking',
  'models:setRouterThinking',
  'decisions:classify',
  'billing:get',
  'billing:update',
  'usage:report',
  'usage:exportCsv',
  'artifacts:saveAs',
  'docPreview:saveAs',
  'memory:listDocs',
  'memory:readDoc',
  'memory:writeDoc',
  'memory:deleteDoc',
  'memory:listSnapshots',
  'memory:rollbackSnapshot',
  'memory:restoreArchive',
  'memory:status',
  'memory:search',
  'memory:reflectNow',
  'facts:list',
  'facts:write',
  'facts:remove',
  'assistantTools:getSettings',
  'assistantTools:updateSettings',
  'assistantTools:testSearch',
  'network:get',
  'network:update',
  'network:test',
  'runtime:snapshot',
  'runtime:probe',
  'runtime:setActive',
  'runtime:inspect',
  'runtime:saveProfile',
  'runtime:removeProfile',
  'runtime:bundled',
  'runtime:ocr',
  'runtime:setOcr',
  'extensions:list',
  'extensions:setEnabled',
  'skills:list',
  'skills:setEnabled',
  'capabilities:list',
  'workers:list',
  'observatory:snapshot',
  'observatory:taskDetail',
  'mcp:list',
  'mcp:save',
  'mcp:setEnabled',
  'mcp:setAutoApprove',
  'mcp:listTools',
  'mcp:setToolAutoApprove',
  'mcp:resetToolApprovals',
  'mcp:remove',
  'mcp:test',
  'mcp:login',
  'mcp:cancelLogin',
  'mcp:completeLoginWithUrl',
  'mcp:logout',
  'mcp:connectPreset',
  'mcp:importJson',
  'runtime:shellExecution',
  'runtime:setShellExecution',
  'skillPacks:list',
  'skillPacks:prepareEnv',
  'skillPacks:setEnabled',
  'skillPacks:enableAll',
  'skillPacks:upgradeEnv',
  'skillPacks:uninstallEnv',
  'channels:list',
  'channels:updateFeishu',
  'channels:updateDingTalk',
  'channels:updateSlack',
  'channels:updateWeCom',
  'channels:updateTelegram',
  'channels:updateQQ',
  'channels:updateGitHub',
  'channels:testConnection',
  'channels:listGitHubRepos',
  'channels:reconnect',
  'channels:approvePairing',
  'channels:rejectPairing',
  'channels:removeAllowlistEntry',
  'channels:forgetTarget',
  'devices:status',
  'devices:createPairingSession',
  'devices:approvePairing',
  'devices:rejectPairing',
  'devices:revoke',
  'devices:setTier',
  'watchdog:incidents',
  'watchdog:actions',
  'watchdog:ask',
  'watchdog:getPolicy',
  'watchdog:savePolicy',
  'watchdog:getModel',
  'watchdog:setModel',
] as const;
export type DesktopBusinessChannel = (typeof DESKTOP_BUSINESS_CHANNELS)[number];
export interface DesktopInvokeRequest { channel: DesktopBusinessChannel; args: readonly unknown[]; }
export const DESKTOP_EVENT_CHANNELS = [
  'chat:snapshot',
  'chat:messageUpdated',
  'company:changed',
  'work:taskChanged',
  'work:progress',
  'router:scheduleChanged',
  'router:realtimeFlowChanged',
  'usage:changed',
  'billing:changed',
  'network:changed',
  'skills:changed',
  'observatory:routerEvent',
  'channels:changed',
  'devices:changed',
  'skillPacks:changed',
  'skillPacks:progress',
  'auth:prompt',
  'auth:promptDismiss',
  'auth:notify',
  'translation:streamEvent',
  'speech:streamEvent',
  'system:notification',
] as const;
export type DesktopEventChannel = (typeof DESKTOP_EVENT_CHANNELS)[number];
export interface DesktopEvent { channel: DesktopEventChannel; payload: unknown; }
export interface DesktopTransport {
  invoke(request: DesktopInvokeRequest): Promise<unknown>;
  subscribe(listener: (event: DesktopEvent) => void): () => void;
}
const channels: ReadonlySet<string> = new Set(DESKTOP_BUSINESS_CHANNELS);
export function isDesktopBusinessChannel(value: unknown): value is DesktopBusinessChannel {
  return typeof value === "string" && channels.has(value);
}

/** JSON-safe recursive codec. The server calls encode/decode at the transport boundary, not in services. */
export type DesktopEncodedValue = null | boolean | number | string | DesktopEncodedValue[] | { [key: string]: DesktopEncodedValue };
const VALUE_TAG = "$opcDesktopValue";
export function encodeDesktopValue(value: unknown): DesktopEncodedValue {
  const visit = (input: unknown, ancestors: Set<object>, depth: number): DesktopEncodedValue => {
    if (depth > 64) throw new Error("Desktop value nesting limit exceeded");
    if (input === undefined) return { [VALUE_TAG]: "undefined" };
    if (input === null || typeof input === "string" || typeof input === "boolean") return input;
    if (typeof input === "number") { if (!Number.isFinite(input)) throw new Error("Desktop values require finite numbers"); return input; }
    if (typeof input !== "object") throw new Error("Unsupported desktop value");
    if (input instanceof ArrayBuffer || input instanceof Uint8Array) {
      const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
      let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
      return { [VALUE_TAG]: input instanceof ArrayBuffer ? "ArrayBuffer" : "Uint8Array", base64: btoa(binary) };
    }
    if (ancestors.has(input)) throw new Error("Cyclic desktop value");
    ancestors.add(input);
    try {
      if (Array.isArray(input)) return input.map(item => visit(item, ancestors, depth + 1));
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) throw new Error("Desktop values require plain objects");
      if (Object.prototype.hasOwnProperty.call(input, VALUE_TAG)) throw new Error("Reserved desktop value tag");
      return Object.fromEntries(Object.entries(input).map(([key,item]) => [key, visit(item, ancestors, depth + 1)]));
    } finally { ancestors.delete(input); }
  };
  return visit(value, new Set(), 0);
}
export function decodeDesktopValue(value: unknown): unknown {
  const visit = (input: unknown, depth: number): unknown => {
    if (depth > 64) throw new Error("Desktop value nesting limit exceeded");
    if (input === null || input === undefined || typeof input === "string" || typeof input === "boolean") return input;
    if (typeof input === "number") { if (!Number.isFinite(input)) throw new Error("Desktop values require finite numbers"); return input; }
    if (Array.isArray(input)) return input.map(item => visit(item, depth + 1));
    if (typeof input !== "object") throw new Error("Unsupported desktop value");
    if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) throw new Error("Desktop values require plain objects");
    const record = input as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(record, VALUE_TAG)) {
      if (record[VALUE_TAG] === "undefined" && Object.keys(record).length === 1) return undefined;
      if ((record[VALUE_TAG] !== "ArrayBuffer" && record[VALUE_TAG] !== "Uint8Array") || typeof record.base64 !== "string" || Object.keys(record).length !== 2 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(record.base64)) throw new Error("Invalid desktop value tag");
      const binary = atob(record.base64); const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      return record[VALUE_TAG] === "ArrayBuffer" ? bytes.buffer : bytes;
    }
    return Object.fromEntries(Object.entries(record).map(([key,item]) => [key, visit(item, depth + 1)]));
  };
  return visit(value, 0);
}
