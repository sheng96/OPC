import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkTask } from "@opc/shared/domain";
import { DurableWorkRunner } from "./durableWorkRunner";
import { notifyTaskTerminal, waitForTaskTerminal } from "./workTaskDefinition";

afterEach(() => vi.useRealTimers());

describe("任务终态通知", () => {
  it("即时唤醒同一任务的全部等待者，保持任务隔离", async () => {
    vi.useFakeTimers();
    const first = waitForTaskTerminal("a", 2_000);
    const second = waitForTaskTerminal("a", 2_000);
    const other = waitForTaskTerminal("b", 2_000);
    notifyTaskTerminal("a");
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(other).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("取消等待会清除计时器和订阅", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const waiting = waitForTaskTerminal("cancel", 2_000, controller.signal);
    controller.abort();
    await expect(waiting).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    notifyTaskTerminal("cancel");
    await expect(
      waitForTaskTerminal("cancel", 2_000, controller.signal),
    ).resolves.toBe(true);
  });

  it("终态恰好在查询期间落盘也无需等待轮询间隔", async () => {
    vi.useFakeTimers();
    const started = Date.now();
    let task = {
      id: "race",
      status: "open",
      title: "任务",
      brief: "完成任务",
      deliverableSpec: "",
      assigneeId: "worker",
      workspaceRelPath: "race",
      acceptanceCommand: ["node", "check.mjs"],
      attempts: 0,
      artifacts: [],
      steps: [],
    } as unknown as WorkTask;
    const waitForTask = vi.fn(async () => {
      if (waitForTask.mock.calls.length === 1) {
        notifyTaskTerminal("race");
        return { state: { status: "running" } };
      }
      return {
        state: {
          status: "terminal",
          outcome: {
            status: "completed",
            result: { verdict: "pass", attempts: 1 },
          },
        },
      };
    });
    const onFinished = vi.fn();
    const runner = new DurableWorkRunner({
      repository: {
        getTask: () => task,
        setStatus: (
          _id: string,
          status: WorkTask["status"],
          patch: Partial<WorkTask> = {},
        ) => {
          task = { ...task, ...patch, status };
        },
        setDurableTaskId: () => undefined,
        addStep: () => undefined,
        listChildren: () => [],
        hasChildren: () => false,
      } as never,
      harnessFor: async () =>
        ({
          harness: { resume: () => undefined, waitForTask },
          root: { commit: async () => "durable-race" },
        }) as never,
      context: async () => ({}) as never,
      workspaceRoot: "/tmp/workspace",
      checksRoot: "/tmp/checks",
      onTaskChanged: () => undefined,
      onFinished,
    });
    await runner.run("race");
    expect(waitForTask).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledOnce();
    expect(Date.now()).toBe(started);
    expect(vi.getTimerCount()).toBe(0);
  });
});
