import { mkdirSync } from "node:fs";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { version } from "../../../package.json";
import { configureKey, decryptSecret, encryptSecret } from "./keyCipher";
import { startAdmin } from "./admin";
import { createMobileAssetHandler } from "./mobileAssets";
import { createServerNetwork } from "./network";
import { ShellExecutionSettingsStore } from "@opc/core/sandbox/settings";
import { createDesktopApi } from "./desktopApi";
import { createServerMcpApi } from "./mcpApi";
import type { RemoteRpcContext } from "@opc/core/remote/coreRpcRouter";
import type {
  RemoteServerDevicesView,
  SystemNotificationAlert,
} from "@opc/shared/domain";
import { IPC, type DocPreviewSource, type UsageFilter } from "@opc/shared/ipc";
import {
  encodeDesktopValue,
  decodeDesktopValue,
  SYSTEM_NOTIFICATION_EVENT,
} from "@opc/shared/desktopTransport";
import { BillingSettingsService } from "@opc/core/work/billingSettings";
import { PiExtensionHost } from "@opc/core/extensions/host";
import { PiSkillHost } from "@opc/core/skills/host";
import { SkillPackService } from "@opc/core/skills/packs";
import { ImageService } from "@opc/core/models/imageService";
import { generateBuddyAvatar } from "@opc/core/models/buddyAvatar";
import { FfmpegBuddyAvatarAnimationProcessor } from '@opc/core/models/buddyAvatarAnimation';
import { VideoService } from "@opc/core/models/videoService";
import { RealtimeFlowRepository } from "@opc/core/data/realtimeFlowRepository";
import { RealtimeEngine } from "@opc/core/realtime/engine";
import { RealtimeFlowService } from "@opc/core/realtime/service";
import { RealtimeWebhookServer } from "@opc/core/realtime/adapters/webhookServer";
import { ChannelStore } from "@opc/core/channels/store";
import { ChannelManager } from "@opc/core/channels/channelManager";
import { createLazyChannelPlugins } from "@opc/core/channels/lazyPlugins";
import { ObservatoryService } from "@opc/core/observatory/observatoryService";
import { getCatalog } from "@opc/core/models/catalog";
import { configureMcpAuth } from "@opc/core/mcp/connection";
import { configureMcpSecrets } from "@opc/core/mcp/secrets";
import { readMcpConfig } from "@opc/core/mcp/config";
import { pathsFor } from "@opc/core/appPaths";
import { createLogger, initLogging } from "@opc/core/logging/logger";
import {
  connectAssistant,
  createMemoryReflector,
  openWorkerLine,
  seedExecutor,
} from "@opc/core/assistantRuntime";

import { ChatService } from "@opc/core/chat/chatService";
import { MarkdownMemoryStore } from "@opc/core/memory/markdownMemoryStore";
import { MemorySearchIndex } from "@opc/core/memory/memorySearchIndex";
import { FactService } from "@opc/core/memory/factService";
import { openCompanyDatabase } from "@opc/core/data/companyDatabase";
import { LibraryRepository } from "@opc/core/data/libraryRepository";
import { BuddyAvatarRepository } from "@opc/core/data/buddyAvatarRepository";
import { ModelConfigService } from "@opc/core/models/modelConfigService";
import { DecisionService } from "@opc/core/models/decisionService";
import { SpeechService } from "@opc/core/models/speechService";
import { CompanyService } from "@opc/core/company/companyService";
import { RuntimeService } from "@opc/core/runtime/service";
import { DocPreviewService } from "@opc/core/preview/docPreviewService";
import { WorkService } from "@opc/core/work/workService";
import {
  shouldPromoteManualCompletion,
  shouldWakeRouterForReport,
} from "@opc/core/work/reportPolicy";
import { SystemEventRepository } from "@opc/core/data/systemEventRepository";
import { WatchdogIncidentRepository } from "@opc/core/data/watchdogIncidentRepository";
import { WatchdogActionRepository } from "@opc/core/data/watchdogActionRepository";
import { WatchdogHost } from "@opc/core/watchdog/host";
import { WatchdogPolicyStore } from "@opc/core/watchdog/policy";
import { WatchdogModelStore } from "@opc/core/watchdog/model";
import { createWatchdogJudge } from "@opc/core/watchdog/judge";
import { createWatchdogAnswerer } from "@opc/core/watchdog/ask";
import { closeAllMcpConnections } from "@opc/core/mcp/connection";
import { OcrSettingsStore } from "@opc/core/ocr/settings";
import { createNodeOcrEngine } from "./ocrEngine";
import { createUsageCsvExport, readFileForRemoteSave } from "./fileTransfer";
import { LocalCapabilityHub } from "./localCapabilityHub";
import { RemoteDesktopBroker } from "./remoteDesktopBroker";
import { createServerBrowserCapability } from "./serverBrowser";
import {
  buildRealtimeAlertNotification,
  buildWatchdogEscalationAlert,
} from "./systemNotifications";
import { LOCAL_CAPABILITY_CATALOG } from "@opc/shared/localCapabilities";
import type { LocalCapabilityInvoker } from "@opc/core/ports/localCapabilities";
import { inspectOcrRuntime } from "@opc/core/ocr/assets";
import { ThreadRepository } from "@opc/core/data/threadRepository";
import { createRouterHost } from "@opc/core/router/routerHost";
import { TriagePolicyStore } from "@opc/core/router/triagePolicy";
import { AssistantToolsService } from "@opc/core/assistant/assistantTools";
import { UsageRepository } from "@opc/core/data/usageRepository";
import { RouterScheduleRepository } from "@opc/core/data/routerScheduleRepository";
import { ScheduleEngine } from "@opc/core/router/scheduleEngine";
import { RemoteDeviceRepository } from "@opc/core/remote/remoteDeviceRepository";
import { RemoteEventHub } from "@opc/core/remote/eventHub";
import { CoreRpcRouter } from "@opc/core/remote/coreRpcRouter";
import { RemoteGatewayServer } from "@opc/core/remote/remoteGatewayServer";

function readConfig() {
  const dir = path.resolve(process.env.BUDDY_DATA_DIR || "/data");
  const port = Number(process.env.BUDDY_PORT || 18790);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("BUDDY_PORT 无效");
  const urls = (process.env.BUDDY_URLS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!urls.length)
    throw new Error("请设置 BUDDY_URLS 为客户端可达的服务器地址");
  const advertisedUrls = urls.map((value) => {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error("BUDDY_URLS 只允许 http(s)://主机[:端口]");
    }
    return url.origin;
  });
  configureKey(process.env.BUDDY_MASTER_KEY || "");
  delete process.env.BUDDY_MASTER_KEY;
  const apiKey = process.env.BUDDY_API_KEY?.trim();
  delete process.env.BUDDY_API_KEY;
  const modelId = process.env.BUDDY_MODEL?.trim();
  const baseUrl = process.env.BUDDY_BASE_URL?.trim();
  if (apiKey || modelId || baseUrl) {
    if (!apiKey || !modelId || !baseUrl)
      throw new Error("模型环境配置需同时填写三项，或全部不填使用桌面设置");
    const url = new URL(baseUrl);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error("BUDDY_BASE_URL 无效");
  }
  return { dir, port, advertisedUrls, modelId, baseUrl, apiKey };
}

async function start() {
  process.umask(0o077);
  const config = readConfig();
  const appPaths = pathsFor(config.dir);
  for (const dir of [
    appPaths.userData,
    appPaths.workspaceDir,
    appPaths.agentsDir,
    appPaths.artifactsDir,
    appPaths.logsDir,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  const logging = initLogging({
    dir: appPaths.logsDir,
    fileName: "server.log",
  });
  const log = createLogger("server");
  log.info("服务启动", {
    version,
    dataDir: config.dir,
    port: config.port,
    logFile: logging.filePath,
  });
  process.on("unhandledRejection", (reason) => {
    log.error("未处理的 Promise 拒绝", { error: reason });
  });
  const db = openCompanyDatabase(appPaths.database);
  const check = db
    .prepare("SELECT value FROM app_setting WHERE key = 'server.key_check'")
    .get() as { value: string } | undefined;
  if (check) {
    try {
      if (decryptSecret(Buffer.from(check.value, "base64")) !== "buddy-server")
        throw new Error();
    } catch {
      throw new Error("BUDDY_MASTER_KEY 与数据卷不匹配，请恢复原密钥");
    }
  } else {
    db.prepare(
      "INSERT INTO app_setting (key, value, updated_at) VALUES ('server.key_check', ?, ?)",
    ).run(encryptSecret("buddy-server").toString("base64"), Date.now());
  }
  const networkRuntime = createServerNetwork(db, {
    encrypt: encryptSecret,
    decrypt: decryptSecret,
  });
  const network = networkRuntime.client;
  const modelConfig = new ModelConfigService(db, undefined, network);
  if (config.modelId && config.baseUrl && config.apiKey) {
    const providerId = "buddy-server";
    const { modelId, baseUrl, apiKey } = config;
    modelConfig.saveProvider({
      id: providerId,
      name: "Buddy Server",
      isCustom: true,
      api: "openai-completions",
      baseUrl,
      apiKey,
    });
    if (
      !modelConfig
        .listProviders()
        .find((p) => p.id === providerId)
        ?.models.some((m) => m.id === modelId)
    ) {
      modelConfig.addModel(providerId, { id: modelId });
    }
    if (!modelConfig.getDefaults().llm)
      modelConfig.setDefault("llm", { providerId, modelId });
    if (!modelConfig.getDefaults().router)
      modelConfig.setDefault("router", { providerId, modelId });
  }
  const repository = new RemoteDeviceRepository(db);
  repository.updateSettings({
    enabled: true,
    allowLan: process.env.BUDDY_LOOPBACK !== "1",
    lanPort: config.port,
    relayUrl: "",
    preventAppSuspension: false,
  });
  const eventHub = new RemoteEventHub();
  seedExecutor(db);
  const threads = new ThreadRepository(db);
  const schedules = new RouterScheduleRepository(db);
  const chat = new ChatService({ db, conversations: [] });
  const conversation = chat.ensureAssistant();
  let activeRouterStream: { conversationId: string; messageId: string } | null =
    null;
  const publishSystemNotification = (
    alert: SystemNotificationAlert,
  ): boolean => {
    publishDesktop(SYSTEM_NOTIFICATION_EVENT, encodeDesktopValue(alert));
    return gateway
      .getStatus()
      .devices.some((device) => device.online && device.tier === "desktop");
  };
  const company = new CompanyService(db);
  const usageRepository = new UsageRepository(db);
  const speech = new SpeechService(modelConfig, network, usageRepository);
  const runtime = new RuntimeService(db, { userDataDir: config.dir, network });
  const triage = new TriagePolicyStore(db);
  const shellExecution = new ShellExecutionSettingsStore(db);
  const billingSettings = new BillingSettingsService(db);
  billingSettings.ensureDefaults();
  const ocrSettings = new OcrSettingsStore(db);
  const ocrAssetsDir =
    process.env.BUDDY_OCR_ASSETS_DIR || path.resolve("resources/ocr");
  const ocr = createNodeOcrEngine({
    assetsDir: ocrAssetsDir,
    settings: ocrSettings,
  });
  const piExtensions = new PiExtensionHost({
    userDataDir: config.dir,
    homeDir: config.dir,
    projectDir: appPaths.workspaceDir,
  });
  const piSkills = new PiSkillHost({
    userDataDir: config.dir,
    bundledDir: path.resolve("resources/skills"),
    managedDir: path.join(config.dir, "skills-managed"),
  });
  const skillPacks = new SkillPackService({
    db,
    userDataDir: config.dir,
    sourceDir: path.resolve("resources/skill-packs"),
    runtime,
    network,
    onSkillsChanged: () => piSkills.invalidateCache(),
  });
  configureMcpAuth(config.dir);
  configureMcpSecrets(config.dir);
  const channelStore = new ChannelStore(db);
  const channels = new ChannelManager({
    store: channelStore,
    threads,
    chat,
    attachmentsDir: path.join(config.dir, "channel-attachments"),
    allowedFileRoots: [
      appPaths.workspaceDir,
      path.join(config.dir, "channel-attachments"),
    ],
    onAcceptedEvent: () => pushTick(),
  });
  for (const plugin of createLazyChannelPlugins(channelStore))
    channels.registerPlugin(plugin);
  const realtimeRepository = new RealtimeFlowRepository(db);
  const realtimeWebhookServer = new RealtimeWebhookServer();
  const realtimeFlows = new RealtimeFlowService({
    repo: realtimeRepository,
    network,
    engine: new RealtimeEngine({
      repo: realtimeRepository,
      network,
      onEventEnqueued: () => pushTick(),
      webhookServer: realtimeWebhookServer,
      sendChannelMessage: (input) => channels.sendProactiveMessage(input),
      notifyDesktop: (input) =>
        publishSystemNotification(
          buildRealtimeAlertNotification({
            ...input,
            conversationId: conversation,
          }),
        ),
    }),
    webhookServer: realtimeWebhookServer,
  });
  const memoryStore = new MarkdownMemoryStore(
    path.join(appPaths.userData, "memory"),
  );
  memoryStore.ensureInitialized();
  const memoryIndex = new MemorySearchIndex(memoryStore);
  const memoryReflector = createMemoryReflector(
    memoryStore,
    memoryIndex,
    modelConfig,
    chat,
  );
  const systemEvents = new SystemEventRepository(db);
  const assistantTools = new AssistantToolsService(db, network);
  const shared = {
    db,
    threads,
    modelConfig,
    usageRepository,
    memoryIndex,
    memoryStore,
    memoryReflector,
    facts: new FactService(db),
    faults: systemEvents,
    assistantTools,
    decisions: new DecisionService(modelConfig, usageRepository),
  };
  let closing = false;
  let retry: NodeJS.Timeout | undefined;
  function retryTick() {
    chat.showActivityError(conversation);
    if (!retry && !closing) retry = setTimeout(pushTick, 30_000);
  }
  function pushTick() {
    if (closing) return;
    clearTimeout(retry);
    retry = undefined;
    void goalRouter.tick().then((report) => {
      if (report.failed) retryTick();
    }, retryTick);
  }
  let localCapabilityHub: LocalCapabilityHub | null = null;
  const remoteDesktop = new RemoteDesktopBroker(() => localCapabilityHub);
  const serverBrowser = createServerBrowserCapability({
    userDataDir: path.join(config.dir, "browser", "profile"),
  });
  const localCapabilityInvoker: LocalCapabilityInvoker = {
    listDescriptors: () => LOCAL_CAPABILITY_CATALOG,
    forTask: (taskId) => ({
      listDescriptors: () => LOCAL_CAPABILITY_CATALOG,
      invoke: (input) => localCapabilityInvoker.invoke({ ...input, taskId: taskId() }),
    }),
    disposeTask: (taskId) => localCapabilityHub?.disposeTask(taskId),
    invoke: async (input) => {
      if (!localCapabilityHub) throw new Error("本机能力服务尚未就绪");
      return localCapabilityHub.invoke(input);
    },
  };
  const images = new ImageService(modelConfig, network, usageRepository);
  const videos = new VideoService(modelConfig, network, usageRepository);
  const avatarProcessor = new FfmpegBuddyAvatarAnimationProcessor();
  let avatarGeneration: AbortController | null = null;
  const buddyAvatar = new BuddyAvatarRepository(db);
  assistantTools.setAvatarGenerator(async (description, animated, toolSignal) => {
    avatarGeneration?.abort();
    const generation = new AbortController();
    avatarGeneration = generation;
    const generated = await generateBuddyAvatar(images, description, {
      animated, videos, processor: avatarProcessor,
      signal: toolSignal ? AbortSignal.any([generation.signal, toolSignal]) : generation.signal,
    });
    if (avatarGeneration !== generation || generation.signal.aborted || toolSignal?.aborted) return { ok: false, error: 'superseded' };
    avatarGeneration = null;
    if (generated.ok) {
      buddyAvatar.save(generated);
      eventHub.publish("avatar:changed", null);
      // 保留旧版桌面客户端的头像更新事件。
      publishDesktop(IPC.avatar.generatedEvent, encodeDesktopValue(generated));
    }
    return generated;
  });
  const work = new WorkService({
    ...shared,
    paths: appPaths,
    runtime,
    network,
    speech,
    wakeRouter: pushTick,
    shellExecution,
    ocr,
    localCapabilities: localCapabilityInvoker,
    desktop: remoteDesktop,
    piSkills,
    piExtensions,
    skillPacks,
    channelStore,
    mcp: () => readMcpConfig({ userDataDir: config.dir }).servers,
    images,
    videos,
    upsertTaskCard: () => undefined,
    onApprovalCard: ({ report, task, tool, shell, mcp }) => {
      chat.appendApprovalCard(conversation, {
        type: "approval",
        reportId: report.id,
        threadId: report.threadId,
        taskId: task.id,
        title: report.title,
        body: report.body,
        state: "pending",
        tool,
        shell,
        mcp,
      });
    },
    onApprovalResolved: (id, state) => chat.updateApprovalCard(id, state),
  });
  threads.onReportCreated = (report) => {
    const thread = report.threadId ? threads.getThread(report.threadId) : null;
    const task = report.taskId ? work.getTask(report.taskId) : undefined;
    if (shouldPromoteManualCompletion(report, thread, task))
      report = threads.promoteReport(report.id) ?? report;
    if (report.kind === "question") {
      chat.appendWorkflowCard(conversation, {
        type: "workflow",
        reportId: report.id,
        threadId: report.threadId,
        taskId: report.taskId ?? undefined,
        kind: "question",
        title: report.title,
        body: report.body,
        state: "pending",
        ...(report.choice ? { choice: report.choice } : {}),
      });
    }
    if (shouldWakeRouterForReport(report)) pushTick();
  };
  threads.onReportRead = (id) => chat.updateWorkflowCard(id, "resolved");
  const goalRouter = createRouterHost({
    ...shared,
    schedules,
    agentsDir: appPaths.agentsDir,
    workspaceDir: appPaths.workspaceDir,
    realtimeFlows,
    channelStore,
    externalReply: async (target, response, text) => {
      await channels.sendExternalReply(target, response, text);
    },
    channels: {
      listTargets: () => channels.listTargets(),
      sendMessage: (input) => channels.sendProactiveMessage(input),
    },
    envFor: () => runtime.envFor() as Record<string, string>,
    context: async () => BACKGROUND_CONTEXT,
    policy: () => triage.get(),
    personalPreferences: () => company.getPersonalPreferences(),
    workerCapabilities: () => work.routerCapabilities(),
    openLine: openWorkerLine(threads, work),
    steer: (id, note, options) => work.steerThread(id, note, options),
    continueLine: (input) => work.continueThread(input),
    abortLine: (id, reason, options) =>
      work.abortThread(id, reason, { ...options, pruneFailedTurn: true }),
    onWorkerRetired: (id) => {
      void work.evictWorkerRuntime(id);
    },
    reply: ({ blocks }) => {
      if (activeRouterStream) {
        chat.clearRouterStream(activeRouterStream.conversationId);
        activeRouterStream = null;
      }
      const text = blocks
        .filter((b) => b.type === "markdown")
        .map((b) => b.text)
        .join("\n\n");
      chat.appendRouterMessage(conversation, text, blocks);
    },
    streamReply: (event) => {
      if (event.type === "clear") {
        if (activeRouterStream) {
          chat.clearRouterStream(activeRouterStream.conversationId);
          activeRouterStream = null;
        }
        return;
      }
      if (event.type === "delta") {
        const text = event.text ?? "";
        if (!text) return;
        if (!activeRouterStream) {
          const messageId = chat.beginRouterStream(conversation);
          if (!messageId) return;
          activeRouterStream = { conversationId: conversation, messageId };
        }
        chat.updateRouterStream(
          activeRouterStream.conversationId,
          activeRouterStream.messageId,
          text,
        );
        return;
      }
      const finalText = event.text?.trim() ?? "";
      if (activeRouterStream) {
        const { conversationId, messageId } = activeRouterStream;
        activeRouterStream = null;
        chat.finishRouterStream(
          conversationId,
          messageId,
          finalText || undefined,
        );
        return;
      }
      if (finalText) chat.appendRouterMessage(conversation, finalText);
    },
    onActivity: (phase, meta) => {
      if (phase === "completed") chat.completeActivity(conversation);
      else if (phase === "error") chat.showActivityError(conversation);
      else chat.setActivity(conversation, phase, undefined, meta);
    },
  });
  const controls = connectAssistant({
    chat,
    work,
    threads,
    memoryReflector,
    appPaths,
    goalRouter,
    pushTick,
  });
  const docPreview = new DocPreviewService({
    workspaceRoot: appPaths.workspaceDir,
    getTask: (id) => work.getTask(id),
    findAttachment: (message, attachment, id) =>
      chat.findAttachment(message, attachment, id),
    openPath: async () => "请在客户端打开文件",
    workerPath: path.join(import.meta.dirname, "spreadsheetWorker.mjs"),
  });
  const uploadDir = path.join(config.dir, "uploads");
  const rpcRouter: CoreRpcRouter = new CoreRpcRouter(
    {
      chat,
      library: new LibraryRepository(db),
      work,
      threads,
      schedules,
      company,
      getBuddyAvatar: buddyAvatar.get,
      speech,
      docPreview,
      eventHub,
      ...controls,
      desktopInvoke: (input, ctx) => desktopApi.invoke(input, ctx.tier, ctx),
      workspaceRoot: appPaths.workspaceDir,
      getAppInfo: () => ({
        name: "Buddy Server",
        version,
        platform: "linux",
        userDataPath: "",
        versions: { electron: "", chrome: "", node: process.versions.node },
      }),
      signRemoteAssetPath: (file, device) =>
        gateway.signRemoteAssetPath(file, device),
      issueHttpToken: (device) => gateway.issueHttpTokenForDevice(device),
      saveUploadedAttachment: (...args) =>
        gateway.saveUploadedAttachment(...args),
      emitDeviceEvent: (...args) => gateway.sendDeviceEvent(...args),
      onLocalCapabilityResponse: (requestId, payload, context) =>
        localCapabilityHub?.handleResponse(requestId, payload, context.deviceId),
      onLocalCapabilityChanged: async (context) => {
        localCapabilityHub?.invalidateDevice(context.deviceId);
        remoteDesktop.invalidateDevice(context.deviceId);
        await work.invalidateAllHarnesses();
      },
    },
    [uploadDir],
  );
  const gateway = new RemoteGatewayServer({
    repository,
    rpcRouter,
    eventHub,
    uploadDir,
    docPreview,
    appVersion: version,
    advertisedUrls: config.advertisedUrls,
    handleExtraHttp: createMobileAssetHandler(),
    docProtocolOptions: {
      pdfjsAssetsDir: path.resolve("node_modules/pdfjs-dist"),
      resolveSessionFile: (id, subPath) =>
        docPreview.resolveProtocolFile(id, subPath),
    },
    onDeviceDisconnected: (id) => { localCapabilityHub?.disconnectDevice(id); remoteDesktop.invalidateDevice(id); void work.invalidateAllHarnesses(); speech.cancelStreamsForOwner('remote:' + id); },
    onStatusChanged: () => publishDevicesChanged(),
  });
  localCapabilityHub = new LocalCapabilityHub(
    {
      sendDeviceEvent: (deviceId, topic, payload) =>
        gateway.sendDeviceEvent(deviceId, topic, payload),
      listConnectedDevices: () => gateway.listConnectedDevices(),
    },
    {
      fallback: {
        invoke: (input) => serverBrowser.invoke(input),
      },
    },
  );
  const devicesView = (): RemoteServerDevicesView => {
    const status = gateway.getStatus();
    return {
      devices: status.devices.map((device) => ({
        id: device.id,
        name: device.name,
        platform: device.platform,
        tier: device.tier,
        online: device.online === true,
        lastIp: device.lastIp,
      })),
      pendingRequests: status.pendingPairings.map((pending) => ({
        requestId: pending.requestId,
        deviceName: pending.deviceName,
        platform: pending.platform,
        remoteIp: pending.remoteIp,
        expiresAt: pending.expiresAt,
      })),
    };
  };
  const observatory = new ObservatoryService({
    work,
    threads,
    models: modelConfig,
    workspaceRoot: appPaths.workspaceDir,
    getRouterState: () => goalRouter.observatoryState(),
    openPath: async () => {
      throw new Error("只能在服务器上访问工作区");
    },
    showItemInFolder: () => {
      throw new Error("只能在服务器上访问工作区");
    },
  });
  const watchdogIncidents = new WatchdogIncidentRepository(db);
  const watchdogActions = new WatchdogActionRepository(db);
  const watchdogPolicy = new WatchdogPolicyStore(db);
  const watchdogModel = new WatchdogModelStore(db);
  const watchdogAsk = createWatchdogAnswerer({
    models: modelConfig,
    incidents: watchdogIncidents,
    actions: watchdogActions,
    events: systemEvents,
  });
  const watchdog = new WatchdogHost({
    businessDb: appPaths.database,
    sessionDb: path.join(config.dir, "watchdog", "watchdog.sqlite"),
    faults: systemEvents,
    incidents: watchdogIncidents,
    judge: createWatchdogJudge(modelConfig, () => watchdogModel.get()),
    modelWire: () => {
      const target = watchdogModel.get() ?? modelConfig.getDefaults().llm;
      if (!target) return null;
      const provider = modelConfig
        .listProviders()
        .find((entry) => entry.id === target.providerId);
      const model = provider?.models.find(
        (entry) => entry.id === target.modelId,
      );
      const apiKey = modelConfig.readKey(target.providerId);
      if (!provider || !model || !apiKey) return null;
      return {
        providerId: provider.id,
        providerName: provider.name,
        baseUrl: provider.baseUrl,
        api: model.api ?? provider.api,
        modelId: model.id,
        modelName: model.name ?? model.id,
        apiKey,
      };
    },
    performAction: async (payload) => {
      const claim = watchdogActions.claim({
        incidentId: payload.incidentId,
        action: payload.action,
        reason: payload.reason,
        evidence: payload.evidence,
      });
      if (claim === "done")
        return { ok: true, message: "这条动作已经执行过（幂等跳过）" };
      if (claim === "in_flight")
        return { ok: false, message: "这条动作正在别处执行，本次没有重复执行" };
      if (claim === "refused")
        return { ok: false, message: "这条动作之前被拒绝过，不再重试" };
      if (claim === "exhausted")
        return { ok: false, message: "这条动作已经试满次数，不再重试" };
      try {
        if (payload.action === "mcp.reconnect") {
          await closeAllMcpConnections();
          await work.invalidateAllHarnesses();
          watchdogActions.finish(
            payload.incidentId,
            payload.action,
            "done",
            "已断开共享连接并让执行体缓存失效，下一个任务会重新挂载",
          );
          return { ok: true, message: "已重连" };
        }
        watchdogActions.finish(
          payload.incidentId,
          payload.action,
          "refused",
          "不在白名单里",
        );
        return { ok: false, message: `不在白名单里：${payload.action}` };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        watchdogActions.finish(
          payload.incidentId,
          payload.action,
          "failed",
          message,
        );
        return { ok: false, message };
      }
    },
    onEscalated: (incident) => {
      if (incident.subjectType !== "task") return false;
      const row = db
        .prepare(`SELECT thread_id, title FROM task WHERE id = ?`)
        .get(incident.subjectId) as
        { thread_id: string | null; title: string } | undefined;
      if (!row?.thread_id) return false;
      threads.addReport({
        threadId: row.thread_id,
        level: "decide",
        title: row.title,
        body: [
          incident.summary,
          incident.verdict
            ? `Watchdog 判断：${incident.verdict}（置信度 ${Math.round((incident.verdictConfidence ?? 0) * 100)}%）${incident.verdictReason ? `；${incident.verdictReason}` : ""}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        taskId: incident.subjectId,
      });
      publishSystemNotification(
        buildWatchdogEscalationAlert({
          incident,
          taskTitle: row.title,
          threadId: row.thread_id,
          conversationId: conversation,
        }),
      );
      return true;
    },
    entry: path.join(import.meta.dirname, "watchdog.mjs"),
  });
  const WATCHDOG_IDLE_STOP_MS = 2 * 60_000;
  let watchdogIdleTimer: NodeJS.Timeout | null = null;
  const hasActiveWorkerTasks = (): boolean => {
    try {
      return Boolean(
        db
          .prepare(
            "SELECT 1 FROM task WHERE status IN ('open', 'running', 'review') LIMIT 1",
          )
          .get(),
      );
    } catch {
      return false;
    }
  };
  const syncWatchdogDemand = (): void => {
    if (closing) return;
    if (hasActiveWorkerTasks()) {
      if (watchdogIdleTimer) {
        clearTimeout(watchdogIdleTimer);
        watchdogIdleTimer = null;
      }
      watchdog.start();
      return;
    }
    if (watchdog.pidForProbe() !== null && !watchdogIdleTimer) {
      watchdogIdleTimer = setTimeout(() => {
        watchdogIdleTimer = null;
        if (!hasActiveWorkerTasks()) void watchdog.stop();
      }, WATCHDOG_IDLE_STOP_MS);
      watchdogIdleTimer.unref?.();
    }
  };
  const watchdogAdapter = {
    incidents: () => watchdogIncidents.listRecent(50),
    actions: () => watchdogActions.listRecent(20),
    ask: (question: unknown) => watchdogAsk(String(question)),
    getPolicy: () => watchdogPolicy.view(),
    savePolicy: (patch: unknown) => watchdogPolicy.save(patch),
    getModel: () => watchdogModel.get(),
    setModel: (ref: unknown) => {
      if (ref === null) {
        const next = watchdogModel.set(null);
        watchdog.refreshModel();
        return next;
      }
      if (typeof ref !== "object" || Array.isArray(ref))
        throw new Error("watchdog:setModel 参数非法");
      const input = ref as { providerId?: unknown; modelId?: unknown };
      if (
        typeof input.providerId !== "string" ||
        typeof input.modelId !== "string"
      )
        throw new Error("watchdog:setModel 需要 providerId 与 modelId");
      const next = watchdogModel.set({
        providerId: input.providerId,
        modelId: input.modelId,
      });
      watchdog.refreshModel();
      return next;
    },
  };
  const artifactSave = {
    saveAs: (taskId: unknown, relPath: unknown) => {
      if (typeof taskId !== "string" || typeof relPath !== "string")
        return { ok: false, error: "artifacts:saveAs 参数非法" };
      const task = work.getTask(taskId);
      if (!task) return { ok: false, error: "未知任务" };
      const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
      if (
        !task.artifacts.some(
          (artifact) =>
            artifact.relPath.replace(/\\/g, "/").replace(/^\.\//, "") ===
            normalized,
        )
      ) {
        return { ok: false, error: "任务产物未登记" };
      }
      const resolved = docPreview.resolveSourceFile({
        kind: "artifact",
        taskId,
        relPath,
      });
      if (!resolved.ok) return resolved;
      return readFileForRemoteSave(resolved.filePath, resolved.fileName);
    },
  };
  const docPreviewSave = {
    saveAs: (source: unknown) => {
      if (!source || typeof source !== "object" || Array.isArray(source))
        return { ok: false, error: "docPreview:saveAs 参数非法" };
      const resolved = docPreview.resolveSourceFile(source as DocPreviewSource);
      if (!resolved.ok) return resolved;
      if (!resolved.canSaveAs)
        return { ok: false, error: "当前文件不支持另存为" };
      return readFileForRemoteSave(resolved.filePath, resolved.fileName);
    },
  };
  const usageExport = createUsageCsvExport((filter) =>
    usageRepository.rowsForExport(filter as UsageFilter),
  );
  const desktopApi = createDesktopApi({
    desktop: {
      inspect: (taskId) => remoteDesktop.inspect({ taskId: String(taskId), workerId: 'preview' }),
      show: (taskId) => remoteDesktop.show(String(taskId)),
      hide: (taskId) => remoteDesktop.hide(typeof taskId === 'string' ? taskId : undefined),
      capturePreview: (raw) => {
        const input = raw as { taskId?: unknown; appId?: unknown };
        if (typeof input.taskId !== 'string') throw new Error('桌面预览缺少任务 ID');
        return remoteDesktop.capturePreview(input.taskId, typeof input.appId === 'string' ? input.appId : undefined);
      },
    },
    chat,
    company,
    work,
    threads,
    schedules,
    triage,
    models: modelConfig,
    decisions: shared.decisions,
    billingSettings,
    usage: usageRepository,
    artifactSave,
    docPreviewSave,
    usageExport,
    memoryStore,
    memoryIndex,
    memoryReflector,
    assistantTools: shared.assistantTools,
    runtime,
    realtimeFlows,
    piSkills,
    piExtensions,
    channels,
    observatory,
    watchdog: watchdogAdapter,
    getModelCatalog: getCatalog,
    onModelsChanged: () => watchdog.refreshModel(),
    publish: (_topic, event) => publishDesktop(event.channel, event.payload),
    devices: {
      status: () => devicesView(),
      createPairingSession: async () => {
        const session = await gateway.createPairingSession();
        return { manualCode: session.manualCode, expiresAt: session.expiresAt };
      },
      approvePairing: (requestId, tier) =>
        gateway.approvePairing(requestId, tier),
      rejectPairing: (requestId) => gateway.rejectPairing(requestId),
      revoke: (deviceId) => gateway.revokeDevice(deviceId),
      setTier: (deviceId, tier) => {
        gateway.setDeviceTier(deviceId, tier);
        return true;
      },
    },
    chatActions: {
      sendMessage: (input, context) =>
        rpcRouter.dispatch(
          "chat.sendMessage",
          input,
          context as RemoteRpcContext,
        ),
    },
    threadActions: {
      startGoal: (goal) => controls.startGoal(String(goal)),
      decide: (input, context) =>
        rpcRouter.dispatch(
          "threads.decide",
          input,
          context as RemoteRpcContext,
        ),
      answer: (input, context) =>
        rpcRouter.dispatch(
          "threads.answer",
          input,
          context as RemoteRpcContext,
        ),
      close: (id, context) =>
        rpcRouter.dispatch(
          "threads.close",
          { threadId: id },
          context as RemoteRpcContext,
        ),
    },
    factActions: {
      list: (filter) => {
        const input =
          filter && typeof filter === "object"
            ? (filter as { threadId?: string; includeHistory?: boolean })
            : {};
        if (input.includeHistory) return shared.facts.history();
        const scopes: Parameters<typeof shared.facts.current>[0] = [
          { type: "global" },
        ];
        if (input.threadId) scopes.push({ type: "thread", id: input.threadId });
        return shared.facts.current(scopes, 100);
      },
      write: (input) =>
        shared.facts.write(input as Parameters<typeof shared.facts.write>[0]),
      remove: (id) => shared.facts.remove(String(id)),
    },
    routerControls: {
      interrupt: (reason) =>
        controls.routerControls.interrupt(reason as string | undefined),
      getContextStats: () => controls.routerControls.getContextStats(),
      compactContext: () => controls.routerControls.compactContext(),
      resetContext: (options) =>
        controls.routerControls.resetContext(
          options as Parameters<typeof controls.routerControls.resetContext>[0],
        ),
    },
    mcp: createServerMcpApi(config.dir, work, (payload) =>
      publishDesktop(IPC.auth.notifyEvent, encodeDesktopValue(payload)),
    ),
    network: networkRuntime.api,
    skillPacks: {
      list: () => skillPacks.list(),
      prepareEnv: async () => {
        try {
          return await skillPacks.prepareEnv((event) =>
            publishDesktop(
              IPC.skillPacks.progressEvent,
              encodeDesktopValue(event),
            ),
          );
        } finally {
          publishDesktop(
            IPC.skillPacks.progressEvent,
            encodeDesktopValue(null),
          );
        }
      },
      setEnabled: async (id, enabled) => {
        const result = await skillPacks.setEnabled(
          String(id),
          Boolean(enabled),
        );
        await work.invalidateAllHarnesses();
        return result;
      },
      enableAll: async () => {
        const result = await skillPacks.enableAll();
        await work.invalidateAllHarnesses();
        return result;
      },
      upgradeEnv: async () => {
        const result = await skillPacks.upgradeEnv();
        await work.invalidateAllHarnesses();
        return result;
      },
      uninstallEnv: () => skillPacks.uninstallEnv(),
    },
    runtimePreferences: {
      shellExecution: () => shellExecution.status(),
      setShellExecution: (next) => {
        const settings = shellExecution.set(
          next as Parameters<typeof shellExecution.set>[0],
        );
        return { ...shellExecution.status(), settings };
      },
      bundled: async () => [await inspectOcrRuntime(ocrAssetsDir)],
      ocr: () => ocrSettings.get(),
      setOcr: (next) => {
        const raw = (next ?? {}) as { enabled?: unknown; detail?: unknown };
        return ocrSettings.set({
          enabled: raw.enabled !== false,
          detail: raw.detail === "lines" ? "lines" : "text",
        });
      },
    },
    subscribeEvents: (emit) => {
      const stops = [
        skillPacks.onChanged((payload) => emit("skillPacks:changed", payload)),
        goalRouter.subscribeObservatory((payload) =>
          emit("observatory:routerEvent", payload),
        ),
      ];
      return () => stops.forEach((stop) => stop());
    },
  });
  function publishDevicesChanged() {
    publishDesktop(IPC.devices.changedEvent, encodeDesktopValue(undefined));
  }
  function publishDesktop(channel: string, payload: unknown) {
    if (channel === IPC.company.changedEvent)
      eventHub.publish("company:changed", decodeDesktopValue(payload));
    for (const device of gateway.getStatus().devices) {
      if (device.online && device.tier === "desktop")
        gateway.sendDeviceEvent(device.id, "server:event", {
          channel,
          payload,
        });
    }
  }
  chat.subscribe((snapshot) => eventHub.publish("chat:snapshot", snapshot));
  chat.subscribeMessageUpdates((update) => {
    eventHub.publish('chat:messageUpdated', update);
    publishDesktop(IPC.chat.messageUpdatedEvent, encodeDesktopValue(update));
  });
  work.subscribe((task) => {
    eventHub.publish("work:taskChanged", task);
    syncWatchdogDemand();
  });
  work.subscribeProgress((progress) =>
    eventHub.publish("work:progress", progress),
  );
  schedules.subscribe(() =>
    eventHub.publish("router:scheduleChanged", undefined),
  );
  const engine = new ScheduleEngine({ schedules, onDue: pushTick });
  await work.recover();
  syncWatchdogDemand();
  await gateway.initialize();
  const admin = await startAdmin(gateway);
  engine.start();
  realtimeFlows.start();
  void channels.startEnabled();
  if (threads.listPendingEvents(1).length) pushTick();
  console.log("Buddy Server ready", config.advertisedUrls);
  setImmediate(() => {
    if (closing) return;
    void goalRouter
      .warmup()
      .catch((error) => console.warn("[router] 预热失败", error));
  });
  async function shutdown() {
    avatarGeneration?.abort();
    if (closing) return;
    closing = true;
    log.info("收到退出信号，开始收尾");
    setTimeout(() => process.exit(1), 12_000).unref();
    clearTimeout(retry);
    if (watchdogIdleTimer) {
      clearTimeout(watchdogIdleTimer);
      watchdogIdleTimer = null;
    }
    await watchdog.stop();
    engine.stop();
    desktopApi.dispose();
    await realtimeFlows.stop();
    await channels.stopAll();
    admin.close();
    await gateway.dispose();
    await goalRouter.close();
    await work.dispose();
    await ocr.dispose();
    memoryReflector.dispose();
    memoryStore.flushPendingState();
    docPreview.dispose();
    localCapabilityHub?.dispose();
    serverBrowser.dispose();
    chat.dispose();
    eventHub.dispose();
    await networkRuntime.dispose();
    db.close();
    process.exit(0);
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
