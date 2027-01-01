import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { CoreRpcRouter } from "./coreRpcRouter";
import { readVideoThumbnail } from "../chat/mediaThumbnail";

vi.mock("../chat/mediaThumbnail", () => ({
  readVideoThumbnail: vi.fn(async () => Buffer.from([255, 216, 255, 217])),
  invalidateVideoThumbnail: vi.fn(),
}));

it("两端都通过已有产出授权获取封面，未登记产出不允许读取", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-thumbnail-rpc-"));
  try {
    fs.mkdirSync(path.join(root, "task"));
    fs.writeFileSync(path.join(root, "task", "video.mp4"), "video");
    const router = new CoreRpcRouter(
      {
        workspaceRoot: root,
        work: {
          getTask: () => ({
            workspaceRelPath: "task",
            artifacts: [{ relPath: "video.mp4" }],
          }),
        },
        signRemoteAssetPath: (value: string) => value,
      } as never,
      [],
    );
    for (const tier of ["standard", "desktop"] as const) {
      const context = { deviceId: tier, deviceName: tier, tier };
      await expect(
        router.dispatch(
          "chatMedia.register",
          { kind: "video", taskId: "t", relPath: "video.mp4", thumbnail: true },
          context,
        ),
      ).resolves.toEqual({
        ok: true,
        thumbnailDataUrl: "data:image/jpeg;base64,/9j/2Q==",
      });
      const calls = vi.mocked(readVideoThumbnail).mock.calls.length;
      await expect(
        router.dispatch(
          "chatMedia.register",
          {
            kind: "video",
            taskId: "t",
            relPath: "unregistered.mp4",
            thumbnail: true,
          },
          context,
        ),
      ).resolves.toMatchObject({ ok: false });
      expect(readVideoThumbnail).toHaveBeenCalledTimes(calls);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
