import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopInstallService } from "./install";
import {
  DesktopBroker,
  desktopCommandOptions,
  desktopSessionId,
  desktopSessionName,
  extractExecErrorOutput,
  indexSnapshotRefs,
  parseCurrentUserSid,
  type DesktopResult,
} from "./broker";

vi.mock("electron", () => ({ app: {}, nativeImage: {} }));
const brokers: DesktopBroker[] = [];
afterEach(async () => {
  for (const broker of brokers.splice(0)) await broker.dispose();
});

function setup() {
  const install = {
    settings: () => ({
      enabled: true,
      controlMode: "hybrid",
      cursorOverlay: true,
      blockedApps: [],
    }),
  } as unknown as DesktopInstallService;
  const broker = new DesktopBroker(install);
  brokers.push(broker);
  const native = vi.spyOn(
    broker as unknown as { raw(args: string[]): Promise<DesktopResult> },
    "raw",
  );
  return { broker, native };
}

describe("desktop native broker", () => {
  it("只给支持目标范围的命令附加应用和窗口参数", () => {
    expect(desktopCommandOptions("snapshot", "Code", "w1")).toEqual([
      "--app",
      "Code",
      "--window-id",
      "w1",
    ]);
    expect(desktopCommandOptions("click", "Code", "w1")).toEqual([]);
  });
  it("只使用真实成功的原生会话标识，并隔离同名前缀任务", () => {
    expect(
      desktopSessionId({ ok: true, text: "", data: { session_id: "s1" } }),
    ).toBe("s1");
    expect(
      desktopSessionId({ ok: false, text: "", data: { session_id: "s1" } }),
    ).toBeUndefined();
    expect(
      desktopSessionId({ ok: true, text: "", data: { session_id: "  " } }),
    ).toBeUndefined();
    expect(desktopSessionName("a/b")).not.toBe(desktopSessionName("a_b"));
  });
  it("保留原生错误输出并正确解析 Windows 用户标识", () => {
    const error = Object.assign(new Error("Command failed"), {
      stdout: '{"ok":false}',
      stderr: "",
    });
    expect(extractExecErrorOutput(error)).toEqual({
      stdout: '{"ok":false}',
      stderr: "Command failed",
    });
    expect(parseCurrentUserSid('"PC\\user","S-1-5-21-123-1001"')).toBe(
      "S-1-5-21-123-1001",
    );
    expect(parseCurrentUserSid("")).toBeUndefined();
  });
  it("记录控件的应用、窗口和边界，供风险判断使用", () => {
    const refs = indexSnapshotRefs({
      app: "Notes",
      window_id: "w1",
      tree: {
        children: [
          {
            ref_id: "@1",
            role: "button",
            name: "发送",
            bounds: { x: 10, y: 20, width: 30, height: 40 },
          },
        ],
      },
    });
    expect(refs.get("@1")).toMatchObject({
      ref: "@1",
      app: "Notes",
      windowId: "w1",
      role: "button",
      name: "发送",
    });
  });
  it("断线时刚创建的会话被结束，不继续执行原任务", async () => {
    const { broker, native } = setup();
    let release: (result: DesktopResult) => void = () => {};
    native.mockImplementation(async (args) =>
      args[0] === "session" && args[1] === "start"
        ? new Promise<DesktopResult>((resolve) => {
            release = resolve;
          })
        : { ok: true, text: "" },
    );
    const pending = broker.execute({ taskId: "t1", workerId: "w1" }, "click", [
      "@1",
    ]);
    const rejected = expect(pending).rejects.toThrow("旧会话已取消");
    await vi.waitFor(() => expect(native).toHaveBeenCalled());
    await broker.disposeSessions();
    release({ ok: true, text: "", data: { session_id: "late-session" } });
    await rejected;
    expect(
      native.mock.calls.some(
        ([args]) => args[0] === "session" && args[1] === "end",
      ),
    ).toBe(true);
    expect(native.mock.calls.some(([args]) => args[0] === "click")).toBe(false);
  });
  it("断线发生在光标提示阶段时，不再派发后续输入动作", async () => {
    const { broker, native } = setup();
    let release: (result: DesktopResult) => void = () => {};
    native.mockImplementation(async (args) => {
      if (args[0] === "session" && args[1] === "start")
        return { ok: true, text: "", data: { session_id: "s1" } };
      if (args[0] === "cursor-overlay")
        return new Promise<DesktopResult>((resolve) => {
          release = resolve;
        });
      return { ok: true, text: "" };
    });
    const pending = broker.execute({ taskId: "t1", workerId: "w1" }, "click", [
      "@1",
    ]);
    await vi.waitFor(() =>
      expect(
        native.mock.calls.some(([args]) => args[0] === "cursor-overlay"),
      ).toBe(true),
    );
    await broker.disposeSessions();
    release({ ok: true, text: "" });
    expect(await pending).toMatchObject({ ok: false });
    expect(native.mock.calls.some(([args]) => args[0] === "click")).toBe(false);
  });
});
