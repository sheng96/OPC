import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppPaths } from "../appPaths";
import {
  openCompanyDatabase,
  type CompanyDatabase,
} from "../data/companyDatabase";
import { ThreadRepository } from "../data/threadRepository";
import { LOCAL_CAPABILITY_CATALOG } from "@opc/shared/localCapabilities";
import type {
  LocalCapabilityInvokeInput,
  LocalCapabilityInvoker,
} from "../ports/localCapabilities";
import type { DurableWorkRunnerDeps } from "./durableWorkRunner";
import type { OwnerQueue } from "./ownerQueue";
import type { RegistrySubject } from "./registrySubject";
import { WorkService } from "./workService";

let dir: string;
let db: CompanyDatabase;
let work: WorkService;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-browser-lifecycle-"));
  db = openCompanyDatabase(path.join(dir, "company.db"));
});
afterEach(async () => {
  await work?.dispose();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function setup() {
  const paths = Object.fromEntries(
    [
      "userData",
      "database",
      "workspaceDir",
      "agentsDir",
      "artifactsDir",
      "logsDir",
      "probeDir",
      "cacheDir",
    ].map((key) => [key, key === "userData" ? dir : path.join(dir, key)]),
  ) as unknown as AppPaths;
  const invoke = vi.fn(async () => ({}));
  const routed = vi.fn(async (_input: LocalCapabilityInvokeInput) => ({
    title: "page",
    elements: [],
  }));
  const disposeTask = vi.fn(async () => {});
  const invoker: LocalCapabilityInvoker = {
    listDescriptors: () => LOCAL_CAPABILITY_CATALOG,
    invoke,
    disposeTask,
    forTask: vi.fn((taskId) => ({
      listDescriptors: () => LOCAL_CAPABILITY_CATALOG,
      invoke: (input) => routed({ ...input, taskId: taskId() }),
    })),
  };
  const threads = new ThreadRepository(db);
  const worker = threads.createWorker({
    name: "测试执行体",
    template: "code",
    skills: [],
  });
  work = new WorkService({
    db,
    paths,
    threads,
    localCapabilities: invoker,
    upsertTaskCard: () => undefined,
  });
  const created = work.createTask({
    title: "浏览器测试",
    contract: { objective: "读取测试网页", deliverable: "摘要", outputs: [] },
    assigneeId: worker.id,
    estTokens: 1000,
  });
  if (!created.ok) throw new Error("测试任务创建失败");
  const internals = work as unknown as {
    runner: {
      deps: DurableWorkRunnerDeps;
      run(taskId: string): Promise<unknown>;
    };
    queue: OwnerQueue;
    refuseToStart(taskId: string): boolean;
    buildToolSlots(
      subject: RegistrySubject,
    ): Promise<{
      slots: Array<{
        name: string;
        extension?: {
          tools?: Array<{
            name: string;
            execute(
              args: object,
              api: object,
              context: object,
            ): Promise<unknown>;
          }>;
        };
      }>;
    }>;
  };
  return {
    invoker,
    invoke,
    routed,
    disposeTask,
    internals,
    task: created.task,
  };
}

describe("WorkService browser task lifecycle", () => {
  it("复用的浏览器工具在实际执行时读取任务标识，结束后不保留旧任务", async () => {
    const { internals, invoker, invoke, routed, task, disposeTask } = setup();
    const { slots } = await internals.buildToolSlots({
      id: task.workerId ?? task.assigneeId,
      name: "测试",
      template: "code",
      skills: [],
    });
    const snapshot = slots
      .find((slot) => slot.name === "opc.local")
      ?.extension?.tools?.find(
        (tool) => tool.name === "local_browser_snapshot",
      );
    expect(snapshot).toBeDefined();
    expect(invoker.forTask).toHaveBeenCalledTimes(1);
    vi.spyOn(internals, "refuseToStart").mockReturnValue(false);
    vi.spyOn(internals.runner, "run").mockImplementation(async () => {
      await snapshot!.execute({}, {}, {});
      internals.runner.deps.onFinished(task.id, "completed", null);
    });
    await internals.queue.enqueueAndWait(
      task.workerId ?? task.assigneeId,
      task.id,
    );
    expect(routed).toHaveBeenCalledWith(
      expect.objectContaining({
        capability: "browser",
        action: "snapshot",
        taskId: task.id,
      }),
    );
    expect(invoke).not.toHaveBeenCalled();
    expect(disposeTask).toHaveBeenCalledWith(task.id);
    await snapshot!.execute({}, {}, {});
    expect(routed).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskId: undefined }),
    );
  });
  it.each(["completed", "failed", "aborted", "orphaned", "faulted"] as const)(
    "%s 终态均释放浏览器任务",
    (outcome) => {
      const { internals, disposeTask, task } = setup();
      internals.runner.deps.onFinished(task.id, outcome, null);
      expect(disposeTask).toHaveBeenCalledWith(task.id);
    },
  );
  it("任务启动异常也释放浏览器任务并清除运行标识", async () => {
    const { internals, disposeTask, task } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(internals, "refuseToStart").mockReturnValue(false);
    vi.spyOn(internals.runner, "run").mockRejectedValue(
      new Error("测试启动异常"),
    );
    await internals.queue.enqueueAndWait(
      task.workerId ?? task.assigneeId,
      task.id,
    );
    expect(disposeTask).toHaveBeenCalledWith(task.id);
    expect(work.getTask(task.id)?.status).toBe("failed");
  });
});
