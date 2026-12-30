import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopCapabilityState } from "@opc/shared/desktopCapabilities";
import {
  LocalCapabilityHub,
  type LocalCapabilityDevice,
} from "./localCapabilityHub";
import { RemoteDesktopBroker } from "./remoteDesktopBroker";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

function state(
  platform: DesktopCapabilityState["platform"] = "darwin",
  enabled = true,
): DesktopCapabilityState {
  return {
    platform,
    settings: {
      enabled,
      controlMode: "hybrid",
      cursorOverlay: true,
      blockedApps: ["1Password"],
      requireApprovalFor: ["payment"],
    },
    status: {
      enabled,
      runtimeHealthy: true,
      healthy: true,
      mcpHealthy: true,
      mcpToolCount: 11,
      installState: "ready",
      supportedSurfaces: ["window"],
      permissions: {
        accessibility: "granted",
        screenRecording: "granted",
        automation: "not_required",
      },
    },
  };
}

function setup() {
  const devices: LocalCapabilityDevice[] = [
    { deviceId: "mac", deviceName: "Mac", tier: "desktop" },
  ];
  const states = new Map([["mac", state()]]);
  const invoke = vi.fn(
    async (
      _id: string,
      input: { action: string; args?: Record<string, unknown> },
    ) => {
      if (input.action === "state") return states.get(_id);
      if (input.action === "execute")
        return {
          result: { ok: true, text: "ok" },
          ...(input.args?.command === "snapshot"
            ? { refs: [{ ref: "@1", app: "Notes", name: "支付" }] }
            : {}),
        };
      if (input.action === "captureScreenshot")
        return {
          ok: true,
          text: "截图",
          dataBase64: "iVBORw0KGgo=",
          path: "C:/private/client.png",
          relPath: "../../client.png",
          frame: {
            originX: 10,
            originY: 20,
            width: 800,
            height: 600,
            scaleFactor: 2,
            capturedAt: 1,
          },
        };
      return [];
    },
  );
  const hub = new LocalCapabilityHub({
    listConnectedDevices: () => devices,
    sendDeviceEvent: () => {},
  });
  vi.spyOn(hub, "invokeOnDevice").mockImplementation(invoke as never);
  const root = new RemoteDesktopBroker(() => hub);
  return { devices, states, invoke, root, hub };
}

describe("RemoteDesktopBroker", () => {
  it("浏览器后绑定电脑时，已创建的桌面接口随共同绑定读取目标平台", async () => {
    const { root, hub, states, devices, invoke } = setup();
    devices.push({ deviceId: "pc", deviceName: "PC", tier: "desktop" });
    states.set("pc", state("win32", false));
    await root.refreshRemote();
    const broker = root.forTask(() => "t1");
    expect(broker.platform).toBe("darwin");
    hub.pinTaskDevice("t1", "pc");
    expect(broker.platform).toBe("win32");
    expect(broker.settings().enabled).toBe(false);
    await broker.listApps();
    expect(invoke).toHaveBeenLastCalledWith(
      "pc",
      expect.objectContaining({ action: "listApps" }),
      120_000,
    );
  });

  it("桌面操作的首次绑定会保留给同一任务的浏览器", async () => {
    const { root, hub } = setup();
    await root.refreshRemote();
    await root.forTask(() => "t1").listApps();
    expect(hub.taskDevice("t1")).toBe("mac");
    expect(() => hub.pinTaskDevice("t1", "other")).toThrow("另一台");
  });
  it("连接变化前发出的快照结果不会恢复旧控件引用", async () => {
    const { root, invoke } = setup();
    await root.refreshRemote();
    let complete: (
      value: Awaited<ReturnType<typeof invoke>>,
    ) => void = () => {};
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const pending = root.execute({ taskId: "t1", workerId: "w1" }, "snapshot");
    const rejected = expect(pending).rejects.toThrow("旧结果已丢弃");
    root.invalidateDevice("mac");
    complete({
      result: { ok: true, text: "old" },
      refs: [{ ref: "@old", app: "Notes", name: "旧控件" }],
    });
    await rejected;
    expect(root.lookupRefMeta("t1", "@old")).toBeUndefined();
    await expect(
      root.execute({ taskId: "t1", workerId: "w1" }, "click", ["@old"]),
    ).rejects.toThrow("重新观察");
  });
  it("从客户端读取运行平台与权限，并给任务保留快照控件信息", async () => {
    const { root, invoke } = setup();
    await root.refreshRemote();
    const broker = root.forTask(() => "t1");
    expect(broker.platform).toBe("darwin");
    expect(broker.settings().blockedApps).toEqual(["1Password"]);
    await broker.execute({ taskId: "t1", workerId: "w1" }, "snapshot");
    expect(broker.lookupRefMeta("t1", "@1")).toMatchObject({
      name: "支付",
      app: "Notes",
    });
    expect(invoke).toHaveBeenLastCalledWith(
      "mac",
      expect.objectContaining({ capability: "desktop", action: "execute" }),
      120_000,
    );
    expect(() => broker.assertAppAllowed("1Password")).toThrow("受保护");
  });

  it("多台电脑同时开启时不猜测目标，也不选择普通手机设备", async () => {
    const { root, states, devices } = setup();
    devices.push({ deviceId: "pc", deviceName: "PC", tier: "desktop" });
    states.set("pc", state("win32"));
    await root.refreshRemote();
    expect(root.status().runtimeHealthy).toBe(false);
    await expect(root.forTask(() => "t1").listApps()).rejects.toThrow(
      "没有唯一",
    );
  });

  it("目标电脑离线后不会将同一任务的操作发给另一台电脑", async () => {
    const { root, states, devices, invoke } = setup();
    await root.refreshRemote();
    const broker = root.forTask(() => "t1");
    await broker.execute({ taskId: "t1", workerId: "w1" }, "snapshot");
    devices.splice(0, 1, { deviceId: "pc", deviceName: "PC", tier: "desktop" });
    states.set("pc", state("win32"));
    root.invalidateDevice("mac");
    await root.refreshRemote();
    invoke.mockClear();
    await expect(
      broker.execute({ taskId: "t1", workerId: "w1" }, "snapshot"),
    ).rejects.toThrow("离线");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("把截图字节写入服务端工作区，忽略客户端路径并登记产出", async () => {
    const { root } = setup();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-remote-desktop-"));
    dirs.push(dir);
    root.setTaskWorkspaceResolver(() => dir);
    const register = vi.fn();
    root.setArtifactRegistrar(register);
    await root.refreshRemote();
    const shot = await root.captureScreenshot({ taskId: "t1", workerId: "w1" });
    expect(shot.relPath).toMatch(/^desktop-shots\/shot-[a-f0-9-]+\.png$/);
    expect(shot.path).toBe(path.join(dir, shot.relPath!));
    expect(fs.readFileSync(shot.path!).toString("base64")).toBe("iVBORw0KGgo=");
    expect(register).toHaveBeenCalledWith("t1", shot.path);
    expect(root.lastCaptureFrame("t1")?.originX).toBe(10);
  });

  it("连接变化后清除旧控件与坐标，重新观察成功才恢复动作", async () => {
    const { root } = setup();
    await root.refreshRemote();
    const input = { taskId: "t1", workerId: "w1" };
    await root.execute(input, "snapshot");
    root.invalidateDevice("mac");
    expect(root.lookupRefMeta("t1", "@1")).toBeUndefined();
    await expect(root.execute(input, "click", ["@1"])).rejects.toThrow(
      "重新观察",
    );
    await root.refreshRemote();
    await root.execute(input, "snapshot");
    await expect(root.execute(input, "click", ["@1"])).resolves.toMatchObject({
      ok: true,
    });
  });

  it("旧客户端不实现桌面能力时隐藏工具，不阻止其他能力运行", async () => {
    const { root, invoke } = setup();
    invoke.mockRejectedValue(new Error("未知本机能力"));
    await expect(root.refreshRemote()).resolves.toBeUndefined();
    expect(root.status().runtimeHealthy).toBe(false);
    await expect(root.capturePreview("missing")).rejects.toThrow("没有活动");
  });

  it("权限变更前发出的状态探测不会覆盖更新后的失效状态", async () => {
    const { root, invoke } = setup();
    let complete: (value: DesktopCapabilityState) => void = () => {};
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const refresh = root.refreshRemote();
    root.invalidateDevice("mac");
    complete(state());
    await refresh;
    expect(root.status().runtimeHealthy).toBe(false);
    await root.refreshRemote();
    expect(root.status().runtimeHealthy).toBe(true);
  });
});
