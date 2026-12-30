import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, nativeImage: {} }));
import { createDesktopCapabilityService } from "../apps/remote-desktop/desktop/service";
import {
  DesktopInstallService,
  desktopReleaseAsset,
  desktopChecksumFor,
} from "../apps/remote-desktop/desktop/install";
import { LocalCapabilityHub } from "../services/server/src/localCapabilityHub";
import { RemoteDesktopBroker } from "../services/server/src/remoteDesktopBroker";
import { decodeDesktopValue } from "@opc/shared/desktopTransport";

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "buddy-desktop-capability-"),
  );
  dirs.push(dir);
  let enabled = true;
  const broker = {
    settings: () => ({
      enabled,
      blockedApps: [],
      requireApprovalFor: [],
      controlMode: "hybrid",
      cursorOverlay: true,
    }),
    status: () => ({ runtimeHealthy: true }),
    execute: vi.fn(async () => ({ ok: true, text: "ok" })),
    listApps: vi.fn(async () => []),
    disposeTask: vi.fn(async () => {}),
    disposeSessions: vi.fn(async () => {}),
    lookupRefMeta: () => undefined,
    assertAppAllowed: vi.fn(),
    setSettings: (patch) => {
      enabled = patch.enabled ?? enabled;
      return broker.settings();
    },
    captureScreenshot: vi.fn(async () => {
      const target = path.join(dir, "shot.png");
      fs.writeFileSync(target, Buffer.from("iVBORw0KGgo=", "base64"));
      return { ok: true, path: target, text: "截图" };
    }),
  };
  const service = createDesktopCapabilityService({ userDataDir: dir, broker });
  const call = (action, taskId = "t1", args = {}) =>
    service.invoke({
      capability: "desktop",
      action,
      args: {
        input: { taskId, workerId: "w1" },
        expiresAt: Date.now() + 60_000,
        ...args,
      },
    });
  return { dir, broker, service, call };
}

describe("desktop capability client", () => {
  it("服务端任务经设备通道调用客户端，截图和执行结果回到服务端", async () => {
    const { service, broker, dir } = setup();
    let hub;
    hub = new LocalCapabilityHub({
      listConnectedDevices: () => [
        { deviceId: "pc", deviceName: "PC", tier: "desktop" },
      ],
      sendDeviceEvent: (_id, _topic, frame) => {
        const request = decodeDesktopValue(frame.payload);
        void service
          .invoke(request)
          .then((result) =>
            hub.handleResponse(request.requestId, result, "pc"),
          );
      },
    });
    const remote = new RemoteDesktopBroker(() => hub);
    remote.setTaskWorkspaceResolver(() => path.join(dir, "server-task"));
    await remote.refreshRemote();
    const task = remote.forTask(() => "t1");
    expect(task.status().runtimeHealthy).toBe(true);
    await task.execute({ taskId: "t1", workerId: "w1" }, "click", ["@1"]);
    expect(broker.execute).toHaveBeenCalledWith(
      { taskId: "t1", workerId: "w1" },
      "click",
      ["@1"],
      {},
    );
    const shot = await task.captureScreenshot({ taskId: "t1", workerId: "w1" });
    expect(shot.ok).toBe(true);
    expect(shot.path).toContain(path.join("server-task", "desktop-shots"));
    expect(fs.readFileSync(shot.path).toString("base64")).toBe("iVBORw0KGgo=");
    await remote.dispose();
    hub.dispose();
  });
  it("关闭时仍可报告状态，但拒绝执行动作", async () => {
    const { service, broker, call } = setup();
    await service.localInvoke("desktop:setSettings", [{ enabled: false }]);
    expect(
      await service.invoke({ capability: "desktop", action: "state" }),
    ).toMatchObject({ ok: true, result: { settings: { enabled: false } } });
    expect(
      await call("execute", "t1", { command: "click", args: ["@1"] }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("未开启") });
    expect(broker.execute).not.toHaveBeenCalled();
  });
  it.each(["bash", "screenshot", "mcp", "session"])(
    "拒绝未开放命令 %s",
    async (command) => {
      const { call, broker } = setup();
      expect(await call("execute", "t1", { command, args: [] })).toMatchObject({
        ok: false,
        error: expect.stringContaining("允许范围"),
      });
      expect(broker.execute).not.toHaveBeenCalled();
    },
  );
  it("同一电脑只允许一个任务控制，任务结束后释放", async () => {
    const { call, broker } = setup();
    expect(await call("listApps")).toMatchObject({ ok: true });
    expect(await call("listApps", "t2")).toMatchObject({
      ok: false,
      error: expect.stringContaining("另一个任务"),
    });
    await call("disposeTask");
    expect(await call("listApps", "t2")).toMatchObject({ ok: true });
    expect(broker.disposeTask).toHaveBeenCalledWith("t1");
  });
  it("过期请求不会触发桌面动作", async () => {
    const { call, broker } = setup();
    expect(
      await call("listApps", "t1", { expiresAt: Date.now() - 1 }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("过期") });
    expect(broker.listApps).not.toHaveBeenCalled();
  });
  it("回传截图字节并清理本机临时文件，不把电脑路径交给服务器", async () => {
    const { call, dir } = setup();
    const shot = await call("captureScreenshot");
    expect(shot).toMatchObject({
      ok: true,
      result: { dataBase64: "iVBORw0KGgo=" },
    });
    expect(shot.result).not.toHaveProperty("path");
    expect(fs.existsSync(path.join(dir, "shot.png"))).toBe(false);
  });
  it("断开连接时取消排队旧请求，释放电脑给新任务", async () => {
    const { call, broker, service } = setup();
    let resolve;
    broker.listApps.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const first = call("listApps");
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    const queued = call("listApps");
    const stopping = service.disconnect();
    resolve([]);
    await stopping;
    await first;
    expect(await queued).toMatchObject({
      ok: false,
      error: expect.stringContaining("取消"),
    });
    expect(await call("listApps", "t2")).toMatchObject({ ok: true });
    expect(broker.listApps).toHaveBeenCalledTimes(2);
  });
  it("新任务等待断线清理完成，状态查询不被执行队列阻塞", async () => {
    const { call, broker, service } = setup();
    let releaseCleanup;
    broker.disposeSessions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseCleanup = resolve;
        }),
    );
    const stopping = service.disconnect();
    const next = call("listApps", "t2");
    await expect(
      service.invoke({ capability: "desktop", action: "state" }),
    ).resolves.toMatchObject({ ok: true });
    expect(broker.listApps).not.toHaveBeenCalled();
    releaseCleanup();
    await stopping;
    expect(await next).toMatchObject({ ok: true });
  });
  it.each([
    ["unknown", {}],
    ["execute", { command: "shell", args: [] }],
    ["execute", { command: "click", args: ["--session=another"] }],
    ["execute", { command: "click", args: [], options: [] }],
    ["captureScreenshot", { options: { screen: -1 } }],
    ["listApps", { expiresAt: Number.POSITIVE_INFINITY }],
    ["listApps", { input: { taskId: "bad", workerId: "w", appId: 42 } }],
  ])("无效请求不会占用电脑控制权 %s", async (action, args) => {
    const { call } = setup();
    expect(await call(action, "bad", args)).toMatchObject({ ok: false });
    expect(await call("listApps", "good")).toMatchObject({ ok: true });
  });
  it("物理鼠标命令始终受到客户端控制模式约束", async () => {
    const { call, broker } = setup();
    await call("execute", "t1", {
      command: "mouse-click",
      args: ["--xy=1,2"],
      options: { headed: false },
    });
    expect(broker.execute).toHaveBeenCalledWith(
      expect.anything(),
      "mouse-click",
      ["--xy=1,2"],
      { headed: true },
    );
  });
  it("锁屏与休眠分别暂停执行，全部恢复后才接受新动作", async () => {
    const { call, service, broker } = setup();
    await service.setSystemState({ locked: true });
    expect(service.state().status.runtimeHealthy).toBe(false);
    expect(await call("listApps")).toMatchObject({
      ok: false,
      error: expect.stringContaining("锁定"),
    });
    await service.setSystemState({ suspended: true });
    await service.setSystemState({ locked: false });
    expect(service.state().status.runtimeHealthy).toBe(false);
    expect(broker.listApps).not.toHaveBeenCalled();
    await service.setSystemState({ suspended: false });
    expect(await call("listApps")).toMatchObject({ ok: true });
  });
});

describe("desktop runtime preferences", () => {
  it("默认关闭，配置保存在电脑目录并能重新读取", () => {
    const { dir } = setup();
    const install = new DesktopInstallService(dir);
    expect(install.settings().enabled).toBe(false);
    install.setSettings({
      enabled: true,
      blockedApps: [" Notes ", "notes"],
      controlMode: "background",
    });
    const restored = new DesktopInstallService(dir);
    expect(restored.settings()).toMatchObject({
      enabled: true,
      blockedApps: ["Notes"],
      controlMode: "background",
    });
    expect(fs.existsSync(path.join(dir, "desktop-settings.json"))).toBe(true);
  });
  it("保留原版固定版本、各系统安装包与完整性校验", () => {
    expect(desktopReleaseAsset("win32", "x64")).toBe(
      "agent-desktop-v1.2.0-x86_64-pc-windows-msvc.tar.gz",
    );
    expect(desktopReleaseAsset("darwin", "arm64")).toContain(
      "aarch64-apple-darwin",
    );
    expect(() => desktopReleaseAsset("linux", "ia32")).toThrow("CPU");
    const digest = "a".repeat(64);
    expect(desktopChecksumFor(digest + "  file.tar.gz", "file.tar.gz")).toBe(
      digest,
    );
    expect(
      desktopChecksumFor(digest + "  other.tar.gz", "file.tar.gz"),
    ).toBeUndefined();
  });
});
