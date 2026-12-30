import { encodeDesktopValue, decodeDesktopValue, isDesktopBusinessChannel, type DesktopInvokeRequest, type DesktopEvent, type DesktopEventChannel } from '../../../packages/shared/src/desktopTransport';
import type { RemoteCapabilityTier } from '@opc/remote-protocol';
import type { RemoteDeviceTierView } from '@opc/shared/domain';
import type { ChatService } from '@opc/core/chat/chatService';
import type { CompanyService } from '@opc/core/company/companyService';
import type { WorkService } from '@opc/core/work/workService';
import type { ThreadRepository } from '@opc/core/data/threadRepository';
import type { RouterScheduleRepository } from '@opc/core/data/routerScheduleRepository';
import type { TriagePolicyStore } from '@opc/core/router/triagePolicy';
import type { ModelConfigService } from '@opc/core/models/modelConfigService';
import type { DecisionService } from '@opc/core/models/decisionService';
import type { BillingSettingsService } from '@opc/core/work/billingSettings';
import type { UsageRepository } from '@opc/core/data/usageRepository';
import type { MarkdownMemoryStore } from '@opc/core/memory/markdownMemoryStore';
import type { MemorySearchIndex } from '@opc/core/memory/memorySearchIndex';
import type { MemoryReflector } from '@opc/core/memory/memoryReflector';
import type { AssistantToolsService } from '@opc/core/assistant/assistantTools';
import type { RuntimeService } from '@opc/core/runtime/service';
import type { RealtimeFlowService } from '@opc/core/realtime/service';
import type { PiSkillHost } from '@opc/core/skills/host';
import type { PiExtensionHost } from '@opc/core/extensions/host';
import type { ObservatoryService } from '@opc/core/observatory/observatoryService';
import type { ChannelManager } from '@opc/core/channels/channelManager';
import type { McpAuthMode, McpExposure, McpServerConfig } from '@opc/core/mcp/contract';
import { normalizeOAuth } from '@opc/core/mcp/config';
/** Only type imports reference desktop service implementations; no Electron runtime import. */
export type DesktopAdapter = Partial<Record<string, (...args: unknown[]) => unknown>>;
export interface DesktopInvocationContext { deviceId: string; deviceName: string; tier: RemoteCapabilityTier; }
export interface DesktopApiDeps {
  chat?: Partial<ChatService>;
  company?: Partial<CompanyService>;
  work?: Partial<WorkService>;
  threads?: Partial<ThreadRepository>;
  schedules?: Partial<RouterScheduleRepository>;
  triage?: Partial<TriagePolicyStore>;
  models?: Partial<ModelConfigService>;
  decisions?: Partial<DecisionService>;
  billingSettings?: Partial<BillingSettingsService>;
  usage?: Partial<UsageRepository>;
  memoryStore?: Partial<MarkdownMemoryStore>;
  memoryIndex?: Partial<MemorySearchIndex>;
  memoryReflector?: Partial<MemoryReflector>;
  assistantTools?: Partial<AssistantToolsService>;
  runtime?: Partial<RuntimeService>;
  realtimeFlows?: Partial<RealtimeFlowService>;
  piSkills?: Partial<PiSkillHost>;
  piExtensions?: Partial<PiExtensionHost>;
  observatory?: Partial<ObservatoryService>;
  channels?: Partial<ChannelManager>;
  watchdog?: DesktopAdapter;
  desktop?: DesktopAdapter;
  artifactSave?: DesktopAdapter;
  docPreviewSave?: DesktopAdapter;
  usageExport?: DesktopAdapter;
  /** Runtime preferences and skill-pack operations require real host adapters (progress callbacks etc.). */
  runtimePreferences?: DesktopAdapter;
  skillPacks?: DesktopAdapter;
  /** These adapters preserve the existing standard RPC authorization/business semantics. */
  chatActions?: { sendMessage?: (input: unknown, context: DesktopInvocationContext) => unknown };
  /** 设备授权管理：仅在 desktop 权限下通过 server.invoke 暴露。 */
  devices?: {
    status?: () => unknown;
    createPairingSession?: () => unknown;
    approvePairing?: (requestId: string, tier: RemoteDeviceTierView) => unknown;
    rejectPairing?: (requestId: string) => unknown;
    revoke?: (deviceId: string) => unknown;
    setTier?: (deviceId: string, tier: RemoteDeviceTierView) => unknown;
  };
  threadActions?: DesktopAdapter;
  factActions?: DesktopAdapter;
  mcp?: DesktopAdapter;
  network?: DesktopAdapter;
  routerControls?: DesktopAdapter;
  /** Catalog is not a ModelConfigService instance method. */
  getModelCatalog?: () => unknown | Promise<unknown>;
  publish?: (topic: "server:event", event: DesktopEvent) => void;
  onModelsChanged?: () => void | Promise<void>;
  subscribeEvents?: (emit: (channel: DesktopEventChannel, payload: unknown) => void) => () => void;
}
export class DesktopApiError extends Error {
  constructor(public readonly code: "FORBIDDEN" | "INVALID_PARAMS" | "NOT_SUPPORTED" | "SERVICE_UNAVAILABLE", message: string) { super(message); this.name = "DesktopApiError"; }
}
const routes = {
  'desktop:inspect': ['desktop', 'inspect', 's'],
  'desktop:show': ['desktop', 'show', 's'],
  'desktop:hide': ['desktop', 'hide', 'S'],
  'desktop:capturePreview': ['desktop', 'capturePreview', 'o'],
  'company:get': ['company', 'get', ''],
  'company:update': ['company', 'update', 'o'],
  'chat:getSnapshot': ['chat', 'getSnapshot', ''],
  'chat:ensureAssistant': ['chat', 'ensureAssistant', ''],
  'chat:markRead': ['chat', 'markRead', 's'],
  'chat:archive': ['chat', 'archiveConversation', 's'],
  'chat:restore': ['chat', 'restoreConversation', 's'],
  'chat:loadOlderMessages': ['chat', 'loadOlderMessages', 'ss'],
  'chat:searchMessages': ['chat', 'searchMessages', 'o'],
  'chat:sendMessage': ['chatActions', 'sendMessage', 'o'],
  'chat:setReaction': ['chat', 'setReaction', 'o'],
  'chat:getMessages': ['chat', 'getMessages', 'sa'],
  'chat:interrupt': ['routerControls', 'interrupt', 'S'],
  'chat:getContextStats': ['routerControls', 'getContextStats', ''],
  'chat:compactContext': ['routerControls', 'compactContext', ''],
  'chat:resetContext': ['routerControls', 'resetContext', 'V'],
  'threads:start': ['threadActions', 'startGoal', 's'],
  'threads:decide': ['threadActions', 'decide', 'o'],
  'threads:answer': ['threadActions', 'answer', 'o'],
  'threads:close': ['threadActions', 'close', 's'],
  'threads:list': ['threads', 'listThreads', 'N'],
  'threads:markRead': ['threads', 'markReportRead', 's'],
  'work:listTasks': ['work', 'listTasks', 'N'],
  'work:subtasks': ['work', 'listSubtasks', 's'],
  'work:trace': ['work', 'listTrace', 'sN'],
  'work:createTask': ['work', 'createTask', 'o'],
  'work:runTask': ['work', 'runTask', 's'],
  'work:abortThread': ['work', 'abortThread', 'sS'],
  'work:setIssueMeta': ['work', 'setIssueMeta', 'so'],
  'work:linkTasks': ['work', 'linkTasks', 'sss'],
  'work:userDecision': ['work', 'userDecision', 'ssS'],
  'router:getTriage': ['triage', 'get', ''],
  'router:setTriage': ['triage', 'set', 'o'],
  'router:listSchedules': ['schedules', 'list', ''],
  'router:listScheduleOccurrences': ['schedules', 'occurrences', 's'],
  'router:createSchedule': ['schedules', 'create', 'o'],
  'router:updateSchedule': ['schedules', 'update', 'so'],
  'router:cancelSchedule': ['schedules', 'cancel', 's'],
  'router:listRealtimeFlows': ['realtimeFlows', 'list', ''],
  'router:createRealtimeFlow': ['realtimeFlows', 'create', 'o'],
  'router:updateRealtimeFlow': ['realtimeFlows', 'update', 'so'],
  'router:pauseRealtimeFlow': ['realtimeFlows', 'pause', 's'],
  'router:deleteRealtimeFlow': ['realtimeFlows', 'delete', 's'],
  'router:testRealtimeFlow': ['realtimeFlows', 'test', 'o'],
  'router:listRealtimeFlowTriggers': ['realtimeFlows', 'listTriggers', 'sN'],
  'router:listRealtimeFlowChecks': ['realtimeFlows', 'listChecks', 'sN'],
  'router:getRealtimeWebhookBaseUrl': ['realtimeFlows', 'getWebhookBaseUrl', ''],
  'models:list': ['models', 'listProviders', ''],
  'models:getCatalog': ['models', 'getCatalog', ''],
  'models:saveProvider': ['models', 'saveProvider', 'o'],
  'models:removeProvider': ['models', 'removeProvider', 's'],
  'models:setKey': ['models', 'setKey', 'ssS'],
  'models:test': ['models', 'test', 'sS'],
  'models:refreshModels': ['models', 'refreshModels', 'sS'],
  'models:addModel': ['models', 'addModel', 'so'],
  'models:supportsOauth': ['models', 'supportsOauth', 's'],
  'models:getDefaults': ['models', 'getDefaults', ''],
  'models:setDefault': ['models', 'setDefault', 'sv'],
  'models:importFromPi': ['models', 'importFromPi', ''],
  'models:getCompaction': ['models', 'getCompaction', ''],
  'models:setCompaction': ['models', 'setCompaction', 'o'],
  'models:setModelContext': ['models', 'setModelContext', 'ssn'],
  'models:setModels': ['models', 'setModels', 'sa'],
  'models:setModelApi': ['models', 'setModelApi', 'sss'],
  'models:setModelPricing': ['models', 'setModelPricing', 'sso'],
  'models:applyBuiltinPricing': ['models', 'applyBuiltinPricing', 's'],
  'models:getThinking': ['models', 'getThinking', ''],
  'models:setThinking': ['models', 'setThinking', 's'],
  'models:getRouterThinking': ['models', 'getRouterThinking', ''],
  'models:setRouterThinking': ['models', 'setRouterThinking', 's'],
  'decisions:classify': ['decisions', 'classify', 'o'],
  'billing:get': ['billingSettings', 'get', ''],
  'billing:update': ['billingSettings', 'update', 'o'],
  'usage:report': ['usage', 'report', 'o'],
  'usage:exportCsv': ['usageExport', 'exportCsv', 'o'],
  'artifacts:saveAs': ['artifactSave', 'saveAs', 'ss'],
  'docPreview:saveAs': ['docPreviewSave', 'saveAs', 'o'],
  'memory:listDocs': ['memoryStore', 'listDocs', ''],
  'memory:readDoc': ['memoryStore', 'readDoc', 's'],
  'memory:writeDoc': ['memoryStore', 'writeDoc', 'ss'],
  'memory:deleteDoc': ['memoryStore', 'deleteDoc', 's'],
  'memory:listSnapshots': ['memoryStore', 'listSnapshots', ''],
  'memory:rollbackSnapshot': ['memoryStore', 'rollbackSnapshot', 's'],
  'memory:restoreArchive': ['memoryStore', 'restoreArchivedDoc', 's'],
  'memory:status': ['memoryStore', 'status', ''],
  'memory:search': ['memoryIndex', 'search', 'sNB'],
  'memory:reflectNow': ['memoryReflector', 'reflectNow', ''],
  'facts:list': ['factActions', 'list', 'O'],
  'facts:write': ['factActions', 'write', 'o'],
  'facts:remove': ['factActions', 'remove', 's'],
  'assistantTools:getSettings': ['assistantTools', 'getSettings', ''],
  'assistantTools:updateSettings': ['assistantTools', 'updateSettings', 'o'],
  'assistantTools:testSearch': ['assistantTools', 'testSearch', 'sS'],
  'network:get': ['network', 'get', ''],
  'network:update': ['network', 'update', 'o'],
  'network:test': ['network', 'test', 'o'],
  'runtime:snapshot': ['runtime', 'snapshot', ''],
  'runtime:probe': ['runtime', 'probe', ''],
  'runtime:setActive': ['runtime', 'setActive', 'sv'],
  'runtime:inspect': ['runtime', 'inspect', 'ss'],
  'runtime:saveProfile': ['runtime', 'saveProfile', 'o'],
  'runtime:removeProfile': ['runtime', 'removeProfile', 's'],
  'runtime:bundled': ['runtimePreferences', 'bundled', ''],
  'runtime:ocr': ['runtimePreferences', 'ocr', ''],
  'runtime:setOcr': ['runtimePreferences', 'setOcr', 'o'],
  'extensions:list': ['piExtensions', 'list', ''],
  'extensions:setEnabled': ['piExtensions', 'setEnabled', 'sbB'],
  'skills:list': ['piSkills', 'list', ''],
  'skills:setEnabled': ['piSkills', 'setEnabled', 'sb'],
  'capabilities:list': ['work', 'capabilities', ''],
  'workers:list': ['threads', 'listAllWorkers', ''],
  'observatory:snapshot': ['observatory', 'snapshot', ''],
  'observatory:taskDetail': ['observatory', 'taskDetail', 's'],
  'mcp:list': ['mcp', 'list', ''],
  'mcp:save': ['mcp', 'save', 'o'],
  'mcp:setEnabled': ['mcp', 'setEnabled', 'o'],
  'mcp:setAutoApprove': ['mcp', 'setAutoApprove', 'o'],
  'mcp:listTools': ['mcp', 'listTools', 's'],
  'mcp:setToolAutoApprove': ['mcp', 'setToolAutoApprove', 'o'],
  'mcp:resetToolApprovals': ['mcp', 'resetToolApprovals', 'o'],
  'mcp:remove': ['mcp', 'remove', 's'],
  'mcp:test': ['mcp', 'test', 's'],
  'mcp:login': ['mcp', 'login', 's'],
  'mcp:cancelLogin': ['mcp', 'cancelLogin', 's'],
  'mcp:completeLoginWithUrl': ['mcp', 'completeLoginWithUrl', 'o'],
  'mcp:logout': ['mcp', 'logout', 's'],
  'mcp:connectPreset': ['mcp', 'connectPreset', 'o'],
  'mcp:importJson': ['mcp', 'importJson', 's'],
  'runtime:shellExecution': ['runtimePreferences', 'shellExecution', ''],
  'runtime:setShellExecution': ['runtimePreferences', 'setShellExecution', 'o'],
  'skillPacks:list': ['skillPacks', 'list', ''],
  'skillPacks:prepareEnv': ['skillPacks', 'prepareEnv', ''],
  'skillPacks:setEnabled': ['skillPacks', 'setEnabled', 'sb'],
  'skillPacks:enableAll': ['skillPacks', 'enableAll', ''],
  'skillPacks:upgradeEnv': ['skillPacks', 'upgradeEnv', ''],
  'skillPacks:uninstallEnv': ['skillPacks', 'uninstallEnv', ''],
  'channels:list': ['channels', 'listViews', ''],
  'channels:updateFeishu': ['channels', 'updateFeishu', 'o'],
  'channels:updateDingTalk': ['channels', 'updateDingTalk', 'o'],
  'channels:updateSlack': ['channels', 'updateSlack', 'o'],
  'channels:updateWeCom': ['channels', 'updateWeCom', 'o'],
  'channels:updateTelegram': ['channels', 'updateTelegram', 'o'],
  'channels:updateQQ': ['channels', 'updateQQ', 'o'],
  'channels:updateGitHub': ['channels', 'updateGitHub', 'o'],
  'channels:testConnection': ['channels', 'testConnection', 'sO'],
  'channels:listGitHubRepos': ['channels', 'listGitHubRepos', 'O'],
  'channels:reconnect': ['channels', 'reconnect', 's'],
  'channels:approvePairing': ['channels', 'approvePairing', 's'],
  'channels:rejectPairing': ['channels', 'rejectPairing', 's'],
  'channels:removeAllowlistEntry': ['channels', 'removeAllowlistEntry', 'sss'],
  'channels:forgetTarget': ['channels', 'forgetTarget', 'ss'],
  'devices:status': ['devices', 'status', ''],
  'devices:createPairingSession': ['devices', 'createPairingSession', ''],
  'devices:approvePairing': ['devices', 'approvePairing', 'ss'],
  'devices:rejectPairing': ['devices', 'rejectPairing', 's'],
  'devices:revoke': ['devices', 'revoke', 's'],
  'devices:setTier': ['devices', 'setTier', 'ss'],
  'watchdog:incidents': ['watchdog', 'incidents', ''],
  'watchdog:actions': ['watchdog', 'actions', ''],
  'watchdog:ask': ['watchdog', 'ask', 's'],
  'watchdog:getPolicy': ['watchdog', 'getPolicy', ''],
  'watchdog:savePolicy': ['watchdog', 'savePolicy', 'o'],
  'watchdog:getModel': ['watchdog', 'getModel', ''],
  'watchdog:setModel': ['watchdog', 'setModel', 'v'],
} as const;
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
function validateArgs(channel: string, args: readonly unknown[], rules: string) {
  if (args.length > rules.length) throw new DesktopApiError("INVALID_PARAMS", `${channel}: too many arguments`);
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!; const value = args[i];
    if (rule === rule.toUpperCase() && value === undefined) continue;
    const kind = rule.toLowerCase();
    const valid = kind === "s" ? typeof value === "string" : kind === "o" ? object(value) : kind === "n" ? typeof value === "number" && Number.isFinite(value) : kind === "b" ? typeof value === "boolean" : kind === "a" ? Array.isArray(value) : kind === "v" ? value === null || typeof value === "string" || object(value) : false;
    if (!valid) throw new DesktopApiError("INVALID_PARAMS", `${channel}: invalid argument ${i + 1}`);
  }
}
export function createDesktopApi(deps: DesktopApiDeps) {
  let disposed = false; const cleanups: (() => void)[] = [];
  const emit = (channel: DesktopEventChannel, payload: unknown) => { if (!disposed) deps.publish?.("server:event", { channel, payload: encodeDesktopValue(payload) }); };
  if (deps.chat?.subscribe) cleanups.push(deps.chat.subscribe(value => emit("chat:snapshot", value)));
  if (deps.work?.subscribe) cleanups.push(deps.work.subscribe(value => emit("work:taskChanged", value)));
  if (deps.work?.subscribeProgress) cleanups.push(deps.work.subscribeProgress(value => emit("work:progress", value)));
  if (deps.usage?.subscribe) cleanups.push(deps.usage.subscribe(() => emit("usage:changed", undefined)));
  if (deps.schedules?.subscribe) cleanups.push(deps.schedules.subscribe(() => emit("router:scheduleChanged", undefined)));
  if (deps.realtimeFlows?.subscribe) cleanups.push(deps.realtimeFlows.subscribe(() => emit("router:realtimeFlowChanged", undefined)));
  if (deps.piSkills?.subscribe) cleanups.push(deps.piSkills.subscribe(value => emit("skills:changed", value)));
  if (deps.channels?.onChanged && deps.channels.listViews) cleanups.push(deps.channels.onChanged(() => emit("channels:changed", deps.channels!.listViews!())));
  if (deps.subscribeEvents) cleanups.push(deps.subscribeEvents(emit));
  async function invoke(request: DesktopInvokeRequest | unknown, tier?: RemoteCapabilityTier, context?: DesktopInvocationContext): Promise<unknown> {
    // Check trust before parsing or invoking any configuration/secret-capable service.
    if (tier !== "desktop") throw new DesktopApiError("FORBIDDEN", "server.invoke requires an explicitly trusted private desktop device");
    if (context && context.tier !== tier) throw new DesktopApiError("FORBIDDEN", "Desktop device context tier mismatch");
    if (disposed) throw new DesktopApiError("SERVICE_UNAVAILABLE", "Desktop API disposed");
    if (!object(request) || typeof request.channel !== "string" || !Array.isArray(request.args)) throw new DesktopApiError("INVALID_PARAMS", "Expected {channel,args}");
    const { channel } = request;
    let args: unknown[];
    try { args = decodeDesktopValue(request.args) as unknown[]; } catch (error) { throw new DesktopApiError("INVALID_PARAMS", error instanceof Error ? error.message : "Invalid encoded arguments"); }
    if (!isDesktopBusinessChannel(channel)) throw new DesktopApiError("NOT_SUPPORTED", `Desktop business channel not supported: ${channel}`);
    const [serviceName, method, rules] = routes[channel]; validateArgs(channel, args, rules);
    if (channel === "models:getCatalog") { if (!deps.getModelCatalog) throw new DesktopApiError("SERVICE_UNAVAILABLE", "Model catalog not initialized"); return encodeDesktopValue(await deps.getModelCatalog()); }
    const service = deps[serviceName] as object | undefined;
    const fn = service && (service as Record<string, unknown>)[method];
    if (typeof fn !== "function") throw new DesktopApiError("SERVICE_UNAVAILABLE", `${channel}: service not initialized`);
    let callArgs: unknown[] = [...args];
    if (channel === "threads:list") callArgs = [{ limit: args[0] ?? 50 }];
    if (channel === "memory:search") callArgs = [args[0], { limit: args[1] ?? 12, minScore: 0.1, includeArchive: args[2] === true }];
    if (channel === "memory:writeDoc") callArgs = [args[0], args[1], { reason: "manual-ui" }];
    if (channel === "memory:deleteDoc") callArgs = [args[0], "manual-ui-delete"];
    if (channel === "memory:restoreArchive") callArgs = [args[0], "manual-ui-restore"];
    if (channel === "memory:status") { if (!deps.memoryReflector?.isReflecting) throw new DesktopApiError("SERVICE_UNAVAILABLE", "Memory reflector not initialized"); callArgs = [deps.memoryReflector.isReflecting()]; }
    if (channel === "runtime:inspect") callArgs = [{ kind: args[0], binary: args[1] }];
    if (channel === "chat:resetContext" && typeof args[0] === "string") callArgs = [{ handoff: args[0] }];
    if (channel === "chat:sendMessage") {
      const input = args[0] as Record<string, unknown>;
      if (typeof input.conversationId !== "string" || typeof input.text !== "string") throw new DesktopApiError("INVALID_PARAMS", "Invalid chat message");
      // Callback MUST dispatch through authenticated CoreRpcRouter, including allowedUploadRoots.
      if (!context?.deviceId) throw new DesktopApiError("SERVICE_UNAVAILABLE", "Authenticated chat device context required");
      callArgs.push(context);
    }
    if (serviceName === "threadActions") callArgs.push(context);
    if (channel === "devices:approvePairing" || channel === "devices:setTier") {
      if (args[1] !== "standard" && args[1] !== "desktop") throw new DesktopApiError("INVALID_PARAMS", `${channel}: tier must be standard or desktop`);
    }
    if ((channel === "models:setKey" || channel === "models:test") && args[channel === "models:setKey" ? 2 : 1] !== undefined && !["llm", "decision", "image", "video", "voice"].includes(String(args[channel === "models:setKey" ? 2 : 1]))) throw new DesktopApiError("INVALID_PARAMS", "Invalid model key scope");
    let result = await (fn as (...args: unknown[]) => unknown).apply(service, callArgs);
    if ((channel === "assistantTools:getSettings" || channel === "assistantTools:updateSettings") && object(result)) {
      // Desktop may write trusted configuration, but remote reads never return plaintext credentials.
      result = Object.fromEntries(Object.entries(result).filter(([key]) => key !== "keys"));
    }
    if (channel.startsWith("models:") && /:(saveProvider|removeProvider|setKey|addModel|setDefault|setModels|setModelApi|setModelPricing|applyBuiltinPricing|setModelContext)$/.test(channel)) {
      if (deps.work?.invalidateAllHarnesses) await deps.work.invalidateAllHarnesses(); await deps.onModelsChanged?.();
    }
    if (channel === "extensions:setEnabled" || channel === "skills:setEnabled") await deps.work?.invalidateAllHarnesses?.();
    if (channel === "company:update") emit("company:changed", result);
    if (channel === "billing:update") emit("billing:changed", result);
    if (channel === "network:update") emit("network:changed", result);
    return encodeDesktopValue(result);
  }
  return { invoke, dispose() { if (disposed) return; disposed = true; for (const cleanup of cleanups.splice(0).reverse()) cleanup(); } };
}

/** Pure server equivalent of desktop IPC MCP draft conversion, including secret extraction. */
function sanitizeStringMap(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter((pair): pair is [string, string] => typeof pair[1] === "string")
    .map(([key, value]) => [key.trim(), value.trim()] as const)
    .filter(([key, value]) => key.length > 0 && value.length > 0);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function draftToMcpConfig(raw: unknown): {
  config: McpServerConfig;
  secrets?: Record<string, string>;
} {
  if (typeof raw !== "object" || raw === null)
    throw new Error("mcp:save 参数非法");
  const draft = raw as Record<string, unknown>;
  const name = typeof draft.name === "string" ? draft.name.trim() : "";
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error(
      "服务器名只能用字母、数字、_ 和 -（它会成为工具名的一部分）",
    );
  }
  const target = typeof draft.target === "string" ? draft.target.trim() : "";
  if (!target) throw new Error("填一个命令或一个地址");

  const exposure: McpExposure | undefined =
    draft.exposure === "deferred" ||
    draft.exposure === "direct" ||
    draft.exposure === "hidden"
      ? draft.exposure
      : undefined;
  const common = {
    name,
    ...(draft.enabled === false ? { enabled: false } : {}),
    ...(draft.autoApprove === true ? { autoApprove: true } : {}),
    ...(exposure ? { exposure } : {}),
    ...(typeof draft.description === "string" && draft.description.trim()
      ? { description: draft.description.trim() }
      : {}),
    ...(typeof draft.connectorId === "string" && draft.connectorId.trim()
      ? { connectorId: draft.connectorId.trim() }
      : {}),
  };

  const secrets = sanitizeStringMap(draft.secrets);

  if (draft.transport === "http") {
    if (!/^https?:\/\//i.test(target))
      throw new Error("HTTP 服务器要一个 http(s) 地址");
    const headers = sanitizeStringMap(draft.headers);
    const oauth = normalizeOAuth(draft.oauth);
    const authMode: McpAuthMode | undefined =
      draft.authMode === "oauth" ||
      draft.authMode === "secret" ||
      draft.authMode === "none"
        ? draft.authMode
        : undefined;
    // 若客户端通过表单传入 oauth.clientSecret，自动存入加密库并改用占位符，避免明文落进 mcp.json。
    let safeOAuth = oauth;
    let mergedSecrets = secrets ? { ...secrets } : undefined;
    if (oauth?.clientSecret && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(oauth.clientSecret)) {
      mergedSecrets = { ...(mergedSecrets ?? {}), OAUTH_CLIENT_SECRET: oauth.clientSecret };
      safeOAuth = { ...oauth, clientSecret: "${OAUTH_CLIENT_SECRET}" };
    }
    return {
      config: {
        ...common,
        url: target,
        ...(headers ? { headers } : {}),
        ...(safeOAuth ? { oauth: safeOAuth } : {}),
        ...(authMode ? { authMode } : {}),
      },
      ...(mergedSecrets ? { secrets: mergedSecrets } : {}),
    };
  }

  const explicitArgs = Array.isArray(draft.args)
    ? draft.args.filter((item): item is string => typeof item === "string")
    : null;
  const parts = explicitArgs ?? target.split(/\s+/);
  const [command, ...args] = parts;
  if (!command) throw new Error("填一个命令");
  const env = sanitizeStringMap(draft.env);
  const cwd = typeof draft.cwd === "string" && draft.cwd.trim() ? draft.cwd.trim() : undefined;
  return {
    config: {
      ...common,
      command,
      ...(args.length > 0 ? { args } : {}),
      ...(env ? { env } : {}),
      ...(cwd ? { cwd } : {}),
    },
    ...(secrets ? { secrets } : {}),
  };
}
