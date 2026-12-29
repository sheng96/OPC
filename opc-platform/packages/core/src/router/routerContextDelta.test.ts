import { describe, expect, it, vi } from "vitest";
import {
  RouterContextDeltaTracker,
  type RouterDeltaPersistedState,
} from "./routerContextDelta";

describe("Router 动态上下文增量", () => {
  it("首轮完整注入，相同内容不重复发送", () => {
    const tracker = new RouterContextDeltaTracker();
    const first = tracker.prepare("conv:1", {
      user: "画像",
      rules: "规则",
      board: "工作线",
    });
    expect(first.prefix).toContain("会话初始上下文");
    expect(first.prefix).toContain("画像");
    first.commit();
    expect(
      tracker.prepare("conv:1", {
        board: "工作线",
        rules: "规则",
        user: " 画像 ",
      }).prefix,
    ).toBeUndefined();
  });

  it("仅发送变更块，清空时明确移除旧信息", () => {
    const tracker = new RouterContextDeltaTracker();
    tracker
      .prepare("conv:1", { user: "画像", rules: "旧规则", mcpAlerts: "待授权" })
      .commit();
    const update = tracker.prepare("conv:1", { user: "画像", rules: "新规则" });
    expect(update.prefix).toContain("[上下文更新]");
    expect(update.prefix).toContain("新规则");
    expect(update.prefix).not.toContain("画像");
    expect(update.prefix).toContain("当前无待授权");
    update.commit();
    expect(tracker.prepare("conv:1", {}).prefix).toContain(
      "用户画像（USER.md）已清空",
    );
  });

  it("失败未提交时，重试仍携带相同更新", () => {
    const tracker = new RouterContextDeltaTracker();
    tracker.prepare("conv:1", { prefs: "旧偏好" }).commit();
    const failed = tracker.prepare("conv:1", { prefs: "新偏好" });
    expect(tracker.prepare("conv:1", { prefs: "新偏好" }).prefix).toEqual(
      failed.prefix,
    );
  });

  it("重置和压缩改变基线后重新发送完整上下文", () => {
    const tracker = new RouterContextDeltaTracker();
    tracker.prepare("conv:1", { facts: "规定", date: "今天" }).commit();
    expect(
      tracker.prepare("conv:2", { facts: "规定", date: "今天" }).prefix,
    ).toContain("会话初始上下文");
    tracker.reset();
    expect(tracker.prepare("conv:1", { facts: "规定" }).prefix).toContain(
      "会话初始上下文",
    );
  });

  it("空会话落下首条消息后绑定基线，保留重启后的指纹", () => {
    let persisted: RouterDeltaPersistedState | null = null;
    const storage = {
      read: () => persisted,
      write: (state: RouterDeltaPersistedState) => {
        persisted = state;
      },
    };
    const tracker = new RouterContextDeltaTracker(storage);
    tracker.prepare("empty", { user: "画像" }).commit();
    tracker.bindBaselineKey("conv:1");
    const restarted = new RouterContextDeltaTracker(storage);
    expect(
      restarted.prepare("conv:1", { user: "画像" }).prefix,
    ).toBeUndefined();
    restarted.bindBaselineKey("conv:2");
    expect(restarted.prepare("conv:2", { user: "画像" }).prefix).toContain(
      "会话初始上下文",
    );
  });

  it.each([
    null,
    {},
    { baselineKey: 123, hashes: {} },
    { baselineKey: "conv:1", hashes: [] },
    { baselineKey: "conv:1", hashes: { user: 1 } },
  ])("损坏的持久化指纹触发完整恢复 %j", (state) => {
    const tracker = new RouterContextDeltaTracker({
      read: () => state,
      write: () => undefined,
    });
    expect(tracker.prepare("conv:1", { user: "画像" }).prefix).toContain(
      "会话初始上下文",
    );
  });

  it("存储读写失败不阻断对话", () => {
    const tracker = new RouterContextDeltaTracker({
      read: () => {
        throw new Error("read failed");
      },
      write: () => {
        throw new Error("write failed");
      },
    });
    expect(() =>
      tracker.prepare("conv:1", { user: "画像" }).commit(),
    ).not.toThrow();
    expect(tracker.prepare("conv:1", { user: "画像" }).prefix).toBeUndefined();
  });

  it("未变化的回合不会包含重复正文", () => {
    const write = vi.fn();
    const tracker = new RouterContextDeltaTracker({ read: () => null, write });
    const blocks = {
      user: "较长画像".repeat(100),
      rules: "长期约束".repeat(100),
    };
    tracker.prepare("conv:1", blocks).commit();
    expect(tracker.prepare("conv:1", blocks).prefix).toBeUndefined();
    tracker.prepare("conv:1", blocks).commit();
    expect(write).toHaveBeenCalledTimes(1);
  });
});
