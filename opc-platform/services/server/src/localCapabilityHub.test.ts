import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeDesktopValue } from "@opc/shared/desktopTransport";
import type {
  LocalCapabilityInvokeRequest,
  LocalCapabilityInvokeResult,
} from "@opc/shared/localCapabilities";
import {
  LocalCapabilityHub,
  type LocalCapabilityDevice,
} from "./localCapabilityHub";
import { LocalCapabilityApprovalRequiredError } from "@opc/core/ports/localCapabilities";

const hubs: LocalCapabilityHub[] = [];
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.dispose();
});
const computer = (id: string): LocalCapabilityDevice => ({
  deviceId: id,
  deviceName: id,
  tier: "desktop",
});

function setup(ids = ["a"]) {
  const devices = ids.map(computer);
  const states = new Map(
    ids.map((id) => [id, { enabled: true, available: true }]),
  );
  const events: Array<{
    deviceId: string;
    request: LocalCapabilityInvokeRequest;
  }> = [];
  const execute = vi.fn(
    async (
      _id: string,
      input: LocalCapabilityInvokeRequest,
    ): Promise<LocalCapabilityInvokeResult> => ({
      ok: true,
      result: { action: input.action },
    }),
  );
  const fallback = { invoke: vi.fn(async () => ({ source: "server" })) };
  const hub = new LocalCapabilityHub(
    {
      listConnectedDevices: () => devices,
      sendDeviceEvent: (deviceId, _topic, raw) => {
        const request = decodeDesktopValue(
          (raw as { payload: unknown }).payload,
        ) as LocalCapabilityInvokeRequest;
        events.push({ deviceId, request });
        const result =
          request.capability === "browser" && request.action === "state"
            ? Promise.resolve({ ok: true, result: states.get(deviceId) })
            : execute(deviceId, request);
        void result.then((payload) =>
          hub.handleResponse(request.requestId!, payload, deviceId),
        );
      },
    },
    { fallback, timeoutMs: 100 },
  );
  hubs.push(hub);
  const call = (action: string, taskId = "t1", extra = {}) =>
    hub.invoke({ capability: "browser", action, taskId, args: {}, ...extra });
  return { hub, devices, states, events, execute, fallback, call };
}

describe("LocalCapabilityHub", () => {
  it("旧会话清理结束前，同一个任务重试也不能重新占用浏览器", async () => {
    const { call, hub, execute } = setup();
    await call("snapshot");
    let finish: (value: LocalCapabilityInvokeResult) => void = () => {};
    execute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const cleaning = hub.disposeTask("t1");
    await vi.waitFor(() =>
      expect(execute).toHaveBeenLastCalledWith(
        "a",
        expect.objectContaining({ action: "releaseTask" }),
      ),
    );
    await expect(call("snapshot")).rejects.toThrow("清理");
    finish({ ok: true });
    await cleaning;
    await expect(call("snapshot")).resolves.toMatchObject({
      action: "snapshot",
    });
  });
  it("首次操作必须有成功快照，失败快照不会放行点击", async () => {
    const { call, execute } = setup();
    await expect(call("click")).rejects.toThrow("页面快照");
    execute.mockResolvedValueOnce({ ok: false, error: "快照失败" });
    await expect(call("snapshot")).rejects.toThrow("快照失败");
    await expect(call("click")).rejects.toThrow("页面快照");
    await call("snapshot");
    await expect(call("click")).resolves.toMatchObject({ action: "click" });
  });
  it.each(["invalidate", "dispose"])(
    "选机期间发生 %s 时迟到状态不能建立绑定",
    async (mode) => {
      const { hub, call, execute } = setup();
      let finish: (value: unknown) => void = () => {};
      vi.spyOn(hub, "invokeOnDevice").mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const pending = call("snapshot");
      const rejected = expect(pending).rejects.toThrow("变化");
      await vi.waitFor(() =>
        expect(hub.invokeOnDevice).toHaveBeenCalledTimes(1),
      );
      if (mode === "dispose") await hub.disposeTask("t1");
      else hub.invalidateDevice("a");
      finish({ enabled: true, available: true });
      await rejected;
      expect(hub.taskDevice("t1")).toBeUndefined();
      expect(execute).not.toHaveBeenCalled();
      await expect(call("snapshot", "t2")).resolves.toMatchObject({
        action: "snapshot",
      });
    },
  );
  it("服务端共享浏览器也按任务互斥，结束后才能由新任务使用", async () => {
    const { hub, call, fallback } = setup([]);
    await call("snapshot");
    await expect(call("snapshot", "t2")).rejects.toThrow("另一个任务");
    await hub.disposeTask("t1");
    await call("snapshot", "t2");
    expect(fallback.invoke).toHaveBeenCalledTimes(2);
  });
  it("只接受目标电脑的回传，其他电脑不能代答", async () => {
    let requestId = "";
    const hub = new LocalCapabilityHub({
      listConnectedDevices: () => [computer("a")],
      sendDeviceEvent: (_id, _topic, raw) => {
        requestId = (
          decodeDesktopValue(
            (raw as { payload: unknown }).payload,
          ) as LocalCapabilityInvokeRequest
        ).requestId!;
      },
    });
    hubs.push(hub);
    const result = hub.invokeOnDevice("a", {
      capability: "desktop",
      action: "state",
    });
    hub.handleResponse(requestId, { ok: true, result: "wrong" }, "b");
    hub.handleResponse(requestId, { ok: true, result: "correct" }, "a");
    await expect(result).resolves.toBe("correct");
  });
  it("浏览器请求必须来自真实任务", async () => {
    const { hub, events } = setup();
    await expect(
      hub.invoke({ capability: "browser", action: "open" }),
    ).rejects.toThrow("绑定");
    expect(events).toHaveLength(0);
  });
  it("两台都在线时，只选择唯一开启浏览器的电脑", async () => {
    const { call, states, devices, execute, hub } = setup(["a", "b"]);
    states.set("a", { enabled: false, available: true });
    devices.push({ deviceId: "phone", deviceName: "Phone", tier: "standard" });
    await call("snapshot");
    expect(hub.taskDevice("t1")).toBe("b");
    expect(execute).toHaveBeenLastCalledWith(
      "b",
      expect.objectContaining({
        action: "snapshot",
        session: expect.objectContaining({ taskId: "t1" }),
      }),
    );
  });
  it("两台同时开启时拒绝选机，不执行动作或转到服务器", async () => {
    const { call, execute, fallback } = setup(["a", "b"]);
    await expect(call("open")).rejects.toThrow("多台电脑");
    expect(execute).not.toHaveBeenCalled();
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
  it("连接列表重排、新电脑上线或开启均不改变已绑定任务", async () => {
    const { call, devices, states, execute } = setup();
    await call("snapshot");
    devices.unshift(computer("b"));
    states.set("b", { enabled: true, available: true });
    await call("click");
    devices.reverse();
    await call("fill");
    expect(execute.mock.calls.every(([id]) => id === "a")).toBe(true);
  });
  it("目标电脑掉线后既不切到另一台电脑，也不回退到服务器", async () => {
    const { call, devices, states, execute, fallback, hub } = setup();
    await call("snapshot");
    devices.splice(0, 1, computer("b"));
    states.set("b", { enabled: true, available: true });
    hub.disconnectDevice("a");
    execute.mockClear();
    await expect(call("snapshot")).rejects.toThrow("离线");
    await expect(call("click")).rejects.toThrow("页面快照");
    expect(execute).not.toHaveBeenCalled();
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
  it("重连后必须先获取新快照，旧控件动作不能直接重放", async () => {
    const { call, hub, execute } = setup();
    await call("snapshot");
    hub.disconnectDevice("a");
    await expect(call("click")).rejects.toThrow("页面快照");
    await call("snapshot");
    await call("click");
    expect(execute).toHaveBeenLastCalledWith(
      "a",
      expect.objectContaining({ action: "click" }),
    );
  });
  it("断线前排队和迟到的请求均失效，不能恢复旧快照", async () => {
    const { call, hub, execute } = setup();
    await call("snapshot");
    let release: (value: LocalCapabilityInvokeResult) => void = () => {};
    execute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = call("snapshot");
    const firstRejected = expect(first).rejects.toThrow("离线");
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    const queued = call("click");
    const queuedRejected = expect(queued).rejects.toThrow("旧操作已取消");
    await Promise.resolve();
    hub.disconnectDevice("a");
    release({ ok: true, result: "old snapshot" });
    await firstRejected;
    await queuedRejected;
    await expect(call("click")).rejects.toThrow("页面快照");
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it("客户端关闭能力或执行失败后不再进行中途回退", async () => {
    const { call, execute, fallback } = setup();
    await call("snapshot");
    execute.mockResolvedValueOnce({ ok: false, error: "本机能力未开启" });
    await expect(call("click")).rejects.toThrow("未开启");
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
  it("首次无电脑或全部明确关闭时选择服务器，并在电脑上线后保持原位置", async () => {
    const { call, devices, states, fallback, execute } = setup([]);
    await call("snapshot");
    devices.push(computer("a"));
    states.set("a", { enabled: true, available: true });
    await call("click");
    expect(fallback.invoke).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
    const disabled = setup(["a", "b"]);
    disabled.states.set("a", { enabled: false, available: true });
    disabled.states.set("b", { enabled: false, available: true });
    await disabled.call("open");
    expect(disabled.fallback.invoke).toHaveBeenCalledTimes(1);
  });
  it("旧客户端或探测失败时拒绝猜测，不按未知状态回退", async () => {
    const { call, states, fallback } = setup();
    states.delete("a");
    await expect(call("open")).rejects.toThrow("无法确认");
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
  it("开启但运行时不可用时明确失败", async () => {
    const { call, states, fallback } = setup();
    states.set("a", { enabled: true, available: false });
    await expect(call("open")).rejects.toThrow("未就绪");
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
  it("审批等待期间即使另一台上线，放行后仍发给原电脑", async () => {
    const { call, devices, states, execute } = setup();
    execute.mockResolvedValueOnce({
      ok: false,
      code: "approval_required",
      approval: { category: "navigation", title: "打开页面" },
    });
    await expect(call("open")).rejects.toBeInstanceOf(
      LocalCapabilityApprovalRequiredError,
    );
    devices.push(computer("b"));
    states.set("b", { enabled: true, available: true });
    await call("open", "t1", { approved: true });
    expect(execute).toHaveBeenLastCalledWith(
      "a",
      expect.objectContaining({ approved: true }),
    );
  });
  it("同一个浏览器只接受一个任务，结束后释放会话与占用", async () => {
    const { call, hub, execute } = setup();
    await call("snapshot");
    await expect(call("snapshot", "t2")).rejects.toThrow("另一个任务");
    await hub.disposeTask("t1");
    expect(
      execute.mock.calls.some(([, input]) => input.action === "releaseTask"),
    ).toBe(true);
    expect(hub.taskDevice("t1")).toBeUndefined();
    await expect(call("snapshot", "t2")).resolves.toMatchObject({
      action: "snapshot",
    });
  });
  it("已有桌面任务绑定时浏览器只使用同一台电脑", async () => {
    const { hub, call, execute } = setup(["a", "b"]);
    hub.pinTaskDevice("t1", "a");
    await call("snapshot");
    expect(execute).toHaveBeenLastCalledWith(
      "a",
      expect.objectContaining({ action: "snapshot" }),
    );
    expect(() => hub.pinTaskDevice("t1", "b")).toThrow("另一台");
  });
  it("已绑定电脑关闭浏览器时拒绝切换，即使另一台已开启", async () => {
    const { hub, call, states, fallback, execute } = setup(["a", "b"]);
    hub.pinTaskDevice("t1", "a");
    states.set("a", { enabled: false, available: true });
    await expect(call("open")).rejects.toThrow("不能切换");
    expect(fallback.invoke).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it("并发首次调用共用一次目标选择，动作串行执行", async () => {
    const { call, events, execute } = setup();
    await Promise.all([call("snapshot"), call("read")]);
    expect(
      events.filter((event) => event.request.action === "state"),
    ).toHaveLength(1);
    expect(execute.mock.calls.map(([, input]) => input.action)).toEqual([
      "snapshot",
      "read",
    ]);
  });
  it("dispose 拒绝所有未完成请求，桌面动作也从不回退", async () => {
    const { hub, fallback, execute } = setup();
    execute.mockImplementationOnce(() => new Promise(() => {}));
    const pending = hub.invokeOnDevice("a", {
      capability: "desktop",
      action: "execute",
    });
    const rejected = expect(pending).rejects.toThrow("服务端正在关闭");
    hub.dispose();
    await rejected;
    await expect(
      hub.invokeOnDevice("missing", { capability: "desktop", action: "state" }),
    ).rejects.toThrow("离线");
    expect(fallback.invoke).not.toHaveBeenCalled();
  });
  it("超时会清理等待，旧结果不能唤醒其他请求", async () => {
    const { hub, execute } = setup();
    execute.mockImplementationOnce(() => new Promise(() => {}));
    await expect(
      hub.invokeOnDevice("a", { capability: "desktop", action: "state" }, 5),
    ).rejects.toThrow("超时");
  });
});
