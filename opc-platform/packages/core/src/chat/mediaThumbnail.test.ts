import { afterEach, expect, it, vi } from "vitest";
import { invalidateVideoThumbnail, readVideoThumbnail } from "./mediaThumbnail";

const { render } = vi.hoisted(() => ({
  render: vi.fn(async () => ({ stdout: Buffer.from([255, 216, 255, 217]) })),
}));
vi.mock("node:child_process", () => ({
  execFile: Object.assign(vi.fn(), {
    [Symbol.for("nodejs.util.promisify.custom")]: render,
  }),
}));
afterEach(() => render.mockClear());

it("相同源共用生成任务，复用小封面，并在删除后清除缓存", async () => {
  const source = { key: "/test/a.mp4\0v1", file: "/test/a.mp4" };
  const results = await Promise.all([
    readVideoThumbnail(source),
    readVideoThumbnail(source),
  ]);
  expect(results[0]).toEqual(Buffer.from([255, 216, 255, 217]));
  await readVideoThumbnail(source);
  expect(render).toHaveBeenCalledTimes(1);
  invalidateVideoThumbnail(source.file);
  await readVideoThumbnail(source);
  expect(render).toHaveBeenCalledTimes(2);
  expect(render).toHaveBeenCalledWith(
    expect.any(String),
    expect.arrayContaining([
      "-protocol_whitelist",
      "file,pipe",
      "-format_whitelist",
      "mov,matroska,ogg",
    ]),
    expect.objectContaining({ windowsHide: true, timeout: 15000 }),
  );
});
it("生成失败不会缓存失败结果，重新请求可以恢复", async () => {
  const source = { key: "retry-cover", file: "/test/b.mp4" };
  render.mockRejectedValueOnce(new Error("decode failed"));
  await expect(readVideoThumbnail(source)).rejects.toThrow("decode failed");
  await expect(readVideoThumbnail(source)).resolves.toEqual(
    Buffer.from([255, 216, 255, 217]),
  );
});
it("不接受没有有效 JPEG 的输出", async () => {
  render.mockResolvedValueOnce({ stdout: Buffer.from("invalid") });
  await expect(
    readVideoThumbnail({ key: "invalid-cover", file: "/test/c.mp4" }),
  ).rejects.toThrow("没有可用画面");
});
