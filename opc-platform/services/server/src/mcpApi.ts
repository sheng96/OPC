import { IPC } from '@opc/shared/ipc';
import type { WorkService } from '@opc/core/work/workService';
import type { McpServerConfig, McpExposure, McpAuthMode } from '@opc/core/mcp/contract';
import { clearMcpFailureBackoff, closeAllMcpConnections, isSystemNpxAvailable } from "@opc/core/mcp/connection";
import {
  connectPresetServer,
  importServersFromJson,
  listServers,
  removeServer,
  saveServer,
  setAutoApprove,
  setServerEnabled,
  listTools,
  setToolAutoApprove,
  resetToolApprovals,
  testServer,
} from "@opc/core/mcp/settings";
import { normalizeOAuth, readMcpConfig } from "@opc/core/mcp/config";
import {
  McpAuthStore,
  authFile,
  cancelMcpLogin,
  isHttp,
  loginMcp,
  submitMcpLoginRedirectUrl,
} from "@opc/core/mcp/auth";

export function createServerMcpApi(userData: string, work: WorkService, notify: (payload: unknown) => void) {
  const appPaths = { userData };
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const ipcMain = { handle(channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) {
    handlers.set(channel, (...args) => fn(undefined, ...args));
  } };
  const shell = { openExternal: async (url: string) => notify({ providerId: "mcp", text: "打开链接完成服务器的 MCP 授权", url }) };
  const mcpOptions = () => ({ userDataDir: appPaths.userData });
  const reloadMcp = async () => {
    await closeAllMcpConnections();
    await work.invalidateAllHarnesses();
  };

  ipcMain.handle(IPC.mcp.list, () => ({
    ...listServers(mcpOptions()),
    npxAvailable: isSystemNpxAvailable(),
  }));
  ipcMain.handle(IPC.mcp.save, async (_event, raw: unknown) => {
    const { config, secrets } = draftToMcpConfig(raw);
    const result = saveServer(mcpOptions(), config, secrets);
    await reloadMcp();
    return result;
  });
  ipcMain.handle(IPC.mcp.setEnabled, async (_event, raw: unknown) => {
    if (typeof raw !== "object" || raw === null) throw new Error("mcp:setEnabled 参数非法");
    const draft = raw as Record<string, unknown>;
    if (typeof draft.name !== "string" || typeof draft.enabled !== "boolean") {
      throw new Error("mcp:setEnabled 需要服务器名和布尔值");
    }
    const result = setServerEnabled(mcpOptions(), draft.name.trim(), draft.enabled);
    await reloadMcp();
    return result;
  });
  ipcMain.handle(IPC.mcp.setAutoApprove, async (_event, raw: unknown) => {
    if (typeof raw !== "object" || raw === null) throw new Error("mcp:setAutoApprove 参数非法");
    const draft = raw as Record<string, unknown>;
    if (typeof draft.name !== "string" || typeof draft.enabled !== "boolean") {
      throw new Error("mcp:setAutoApprove 需要服务器名和布尔值");
    }
    const result = setAutoApprove(mcpOptions(), draft.name.trim(), draft.enabled);
    await reloadMcp();
    return result;
  });
  ipcMain.handle(IPC.mcp.listTools, async (_event, name: unknown) => {
    if (typeof name !== 'string' || !name.trim()) throw new Error('mcp:listTools 需要服务器名');
    return listTools(mcpOptions(), name.trim());
  });
  ipcMain.handle(IPC.mcp.setToolAutoApprove, async (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) throw new Error('mcp:setToolAutoApprove 参数非法');
    const draft = raw as Record<string, unknown>;
    if (typeof draft.server !== 'string' || typeof draft.tool !== 'string' ||
      (typeof draft.enabled !== 'boolean' && draft.enabled !== null)) {
      throw new Error('mcp:setToolAutoApprove 参数非法');
    }
    const result = await setToolAutoApprove(mcpOptions(), draft.server.trim(), draft.tool, draft.enabled);
    await reloadMcp();
    return result;
  });
  ipcMain.handle(IPC.mcp.resetToolApprovals, async (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) throw new Error('mcp:resetToolApprovals 参数非法');
    const draft = raw as Record<string, unknown>;
    if (typeof draft.server !== 'string' || typeof draft.enabled !== 'boolean') {
      throw new Error('mcp:resetToolApprovals 参数非法');
    }
    const result = resetToolApprovals(mcpOptions(), draft.server.trim(), draft.enabled);
    await reloadMcp();
    return result;
  });
  ipcMain.handle(IPC.mcp.remove, async (_event, name: unknown) => {
    if (typeof name !== "string" || !name.trim())
      throw new Error("mcp:remove 需要服务器名");
    const result = removeServer(mcpOptions(), name.trim());
    await reloadMcp();
    return result;
  });
  const mcpConfigFor = (name: unknown): McpServerConfig => {
    if (typeof name !== "string" || !name.trim())
      throw new Error("mcp 需要服务器名");
    const config = readMcpConfig({
      userDataDir: appPaths.userData,
    }).servers.find((server) => server.name === name.trim());
    if (!config) throw new Error(`没有这个服务器：${name}`);
    return config;
  };
  ipcMain.handle(IPC.mcp.test, async (_event, name: unknown) => {
    const config = mcpConfigFor(name);
    clearMcpFailureBackoff(config.name);
    return testServer(config, undefined, appPaths.userData);
  });

  ipcMain.handle(IPC.mcp.login, async (_event, name: unknown) => {
    const config = mcpConfigFor(name);
    if (!isHttp(config))
      throw new Error(
        "只有 HTTP 服务器需要登录：stdio 的凭据在它自己的环境变量里",
      );
    const store = new McpAuthStore(authFile(appPaths.userData), config.name);
    const result = await loginMcp(config, {
      store,
      openBrowser: (url) => shell.openExternal(url),
    });
    if (!result.ok) throw new Error(result.error);
    await reloadMcp();
    return listServers(mcpOptions());
  });
  ipcMain.handle(IPC.mcp.cancelLogin, (_event, name: unknown) => {
    if (typeof name !== "string" || !name.trim()) {
      throw new Error("mcp:cancelLogin 需要服务器名");
    }
    return { ok: cancelMcpLogin(name.trim()) };
  });
  ipcMain.handle(IPC.mcp.completeLoginWithUrl, (_event, raw: unknown) => {
    if (typeof raw !== "object" || raw === null) {
      throw new Error("mcp:completeLoginWithUrl 参数非法");
    }
    const payload = raw as Record<string, unknown>;
    if (typeof payload.name !== "string" || typeof payload.redirectUrl !== "string") {
      throw new Error("mcp:completeLoginWithUrl 需要服务器名与回调链接");
    }
    return { ok: submitMcpLoginRedirectUrl(payload.name.trim(), payload.redirectUrl) };
  });
  ipcMain.handle(IPC.mcp.logout, async (_event, name: unknown) => {
    const config = mcpConfigFor(name);
    new McpAuthStore(authFile(appPaths.userData), config.name).clear();
    await reloadMcp();
    return listServers(mcpOptions());
  });
  ipcMain.handle(IPC.mcp.connectPreset, async (_event, raw: unknown) => {
    if (typeof raw !== "object" || raw === null) {
      throw new Error("mcp:connectPreset 参数非法");
    }
    const payload = raw as Record<string, unknown>;
    if (typeof payload.presetId !== "string" || !payload.presetId.trim()) {
      throw new Error("mcp:connectPreset 需要 presetId");
    }
    const result = await connectPresetServer(
      mcpOptions(),
      {
        presetId: payload.presetId.trim(),
        ...(typeof payload.secretValue === "string"
          ? { secretValue: payload.secretValue }
          : {}),
      },
      { openBrowser: (url) => shell.openExternal(url) },
    );
    if (result.ok) await reloadMcp();
    return result;
  });
  ipcMain.handle(IPC.mcp.importJson, async (_event, rawJson: unknown) => {
    if (typeof rawJson !== "string" || !rawJson.trim()) {
      throw new Error("请粘贴合法的 mcpServers JSON 配置");
    }
    const result = importServersFromJson(mcpOptions(), rawJson);
    if (result.imported.length > 0) await reloadMcp();
    return result;
  });
  return Object.fromEntries([...handlers].map(([channel, fn]) => [channel.slice(4), fn]));
}
function sanitizeStringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out = Object.fromEntries(Object.entries(value).filter(([,v]) => typeof v === "string")) as Record<string, string>;
  return Object.keys(out).length ? out : undefined;
}
function draftToMcpConfig(raw: unknown): {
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
