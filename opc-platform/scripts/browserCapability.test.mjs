import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import localCapabilities from "../apps/remote-desktop/localCapabilities.cjs";
import { LocalCapabilityHub } from "../services/server/src/localCapabilityHub";
import { decodeDesktopValue } from "@opc/shared/desktopTransport";

const services = [];
const hubs = [];
const dirs = [];
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.dispose();
  for (const service of services.splice(0)) service.dispose();
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-browser-task-"));
  dirs.push(dir);
  const browser = {
    invoke: vi.fn(async ({ action }) => ({ action })),
    classifyClick: vi.fn(async () => ({ preview: "普通按钮" })),
    classifyInput: vi.fn(async () => ({ preview: "搜索词" })),
    dispose: vi.fn(),
  };
  const service = localCapabilities.createLocalCapabilityService({
    prefsPath: path.join(dir, "prefs.json"),
    browser,
  });
  services.push(service);
  service.setEnabled("browser", true);
  const request = (action, taskId = "t1", extra = {}) => ({
    capability: "browser",
    action,
    args: {},
    session: {
      taskId,
      sessionId: "session-" + taskId,
      expiresAt: Date.now() + 60_000,
    },
    ...extra,
  });
  const call = (action, taskId, extra) =>
    service.invokeTask(request(action, taskId, extra));
  return { browser, service, call, request };
}

describe("browser capability task sessions", () => {
  it("关闭时仍能报告浏览器状态，执行请求不占用会话", async () => {
    const { service, call, browser } = setup();
    service.setEnabled("browser", false);
    expect(
      await service.invokeTask({ capability: "browser", action: "state" }),
    ).toMatchObject({ ok: true, result: { enabled: false, available: true } });
    expect(await call("snapshot")).toMatchObject({ ok: false });
    service.setEnabled("browser", true);
    expect(await call("snapshot", "t2")).toMatchObject({ ok: true });
    expect(browser.invoke).toHaveBeenCalledTimes(1);
  });
  it("拒绝缺少会话、过期与不支持的请求", async () => {
    const { service, call, browser } = setup();
    expect(
      await service.invokeTask({ capability: "browser", action: "click" }),
    ).toMatchObject({ ok: false });
    expect(
      await call("click", "t1", {
        session: { taskId: "t1", sessionId: "s", expiresAt: Date.now() - 1 },
      }),
    ).toMatchObject({ ok: false });
    expect(await call("raw-evaluate")).toMatchObject({ ok: false });
    expect(browser.invoke).not.toHaveBeenCalled();
    expect(await call("snapshot", "t2")).toMatchObject({ ok: true });
  });
  it("不同任务和同任务的其他会话不能占用浏览器", async () => {
    const { call, browser } = setup();
    await call("snapshot");
    expect(await call("read", "t2")).toMatchObject({
      ok: false,
      error: expect.stringContaining("另一个任务"),
    });
    expect(
      await call("read", "t1", {
        session: {
          taskId: "t1",
          sessionId: "new",
          expiresAt: Date.now() + 1000,
        },
      }),
    ).toMatchObject({ ok: false });
    expect(browser.invoke).toHaveBeenCalledTimes(1);
  });
  it("仅匹配的释放请求可结束会话，下一任务重新申请域名审批", async () => {
    const { call, browser } = setup();
    await call("open", "t1", {
      args: { url: "https://example.com/" },
      approved: true,
    });
    await call("releaseTask", "wrong");
    expect(await call("snapshot", "t2")).toMatchObject({ ok: false });
    await call("releaseTask");
    expect(
      await call("open", "t2", { args: { url: "https://example.com/" } }),
    ).toMatchObject({ ok: false, code: "approval_required" });
    expect(browser.invoke).toHaveBeenCalledTimes(1);
  });
  it("断线使排队请求和迟到结果失效，新任务等待旧动作退出", async () => {
    const { service, call, browser } = setup();
    let finish;
    browser.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = call("snapshot");
    await vi.waitFor(() => expect(browser.invoke).toHaveBeenCalledTimes(1));
    const queued = call("click");
    service.disconnectTasks();
    const next = call("snapshot", "t2");
    await Promise.resolve();
    expect(browser.invoke).toHaveBeenCalledTimes(1);
    finish({ action: "old" });
    expect(await first).toMatchObject({ ok: false });
    expect(await queued).toMatchObject({ ok: false });
    expect(await next).toMatchObject({ ok: true });
    expect(browser.invoke.mock.calls.map(([input]) => input.action)).toEqual([
      "snapshot",
      "snapshot",
    ]);
  });
  it.each(["disconnect", "disable", "config"])(
    "风险判断等待中发生 %s 不再派发动作",
    async (mode) => {
      const { service, call, browser } = setup();
      await call("snapshot");
      browser.invoke.mockClear();
      let finish;
      browser.classifyInput.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const pending = call("fill", "t1", { args: { ref: "e1", text: "test" } });
      await vi.waitFor(() =>
        expect(browser.classifyInput).toHaveBeenCalledTimes(1),
      );
      if (mode === "disable") service.setEnabled("browser", false);
      else if (mode === "config")
        service.setConfig({ browser: { inputMode: "instant" } });
      else service.disconnectTasks();
      finish({ preview: "搜索词" });
      expect(await pending).toMatchObject({ ok: false });
      expect(browser.invoke).not.toHaveBeenCalled();
    },
  );
  it("排队和风险判断期间过期的动作都不会执行", async () => {
    const { call, browser } = setup();
    await call("snapshot");
    browser.invoke.mockClear();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let finish;
    browser.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = call("snapshot");
    await vi.waitFor(() => expect(browser.invoke).toHaveBeenCalledTimes(1));
    const queued = call("click");
    now += 61_000;
    finish({});
    expect(await first).toMatchObject({ ok: false });
    expect(await queued).toMatchObject({ ok: false });
    let classify;
    browser.classifyInput.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          classify = resolve;
        }),
    );
    const input = call("fill");
    await vi.waitFor(() =>
      expect(browser.classifyInput).toHaveBeenCalledTimes(1),
    );
    now += 61_000;
    classify({ preview: "搜索词" });
    expect(await input).toMatchObject({
      ok: false,
      error: expect.stringContaining("过期"),
    });
    expect(browser.invoke).toHaveBeenCalledTimes(1);
  });
  it("审批、敏感字段和域名限制仍然有效", async () => {
    const { call, service, browser } = setup();
    await call("snapshot");
    browser.invoke.mockClear();
    expect(
      await call("open", "t1", { args: { url: "https://example.com/" } }),
    ).toMatchObject({ code: "approval_required" });
    expect(
      await call("fill", "t1", { args: { sensitive: true, text: "secret" } }),
    ).toMatchObject({ ok: false });
    browser.classifyClick.mockResolvedValueOnce({ preview: "删除" });
    expect(await call("click")).toMatchObject({ code: "approval_required" });
    service.setConfig({ browser: { blockedDomains: ["example.com"] } });
    expect(
      await call("open", "t1", {
        args: { url: "https://example.com/" },
        approved: true,
      }),
    ).toMatchObject({ ok: false });
    expect(browser.invoke).not.toHaveBeenCalled();
  });
  it("断线后即使旧点击才抵达客户端，也必须重新获取快照", async () => {
    const { service, call, browser } = setup();
    await call("snapshot");
    service.disconnectTasks();
    expect(await call("click")).toMatchObject({
      ok: false,
      error: expect.stringContaining("页面快照"),
    });
    expect(browser.invoke).toHaveBeenCalledTimes(1);
    await call("snapshot");
    expect(await call("click")).toMatchObject({ ok: true });
  });
  it("真实服务端协调器连接两个客户端服务，重排和重连均不改派", async () => {
    const a = setup();
    const b = setup();
    b.service.setEnabled("browser", false);
    const devices = ["a", "b"].map((deviceId) => ({
      deviceId,
      deviceName: deviceId,
      tier: "desktop",
    }));
    const clients = { a: a.service, b: b.service };
    const fallback = { invoke: vi.fn() };
    const hub = new LocalCapabilityHub(
      {
        listConnectedDevices: () => devices,
        sendDeviceEvent(deviceId, _topic, frame) {
          const request = decodeDesktopValue(frame.payload);
          void clients[deviceId]
            .invokeTask(request)
            .then((result) =>
              hub.handleResponse(request.requestId, result, deviceId),
            );
        },
      },
      { fallback },
    );
    hubs.push(hub);
    const invoke = (action) =>
      hub.invoke({
        capability: "browser",
        action,
        taskId: "task",
        args: { ref: "e1" },
      });
    await expect(invoke("click")).rejects.toThrow("页面快照");
    await invoke("snapshot");
    b.service.setEnabled("browser", true);
    devices.reverse();
    await invoke("click");
    hub.disconnectDevice("a");
    a.service.disconnectTasks();
    await expect(invoke("click")).rejects.toThrow("页面快照");
    await invoke("snapshot");
    await invoke("click");
    await hub.disposeTask("task");
    expect(a.browser.invoke.mock.calls.map(([input]) => input.action)).toEqual([
      "snapshot",
      "click",
      "snapshot",
      "click",
    ]);
    expect(b.browser.invoke).not.toHaveBeenCalled();
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
});
