import { expect, it, vi } from "vitest";
import type { ImageModelCapabilities } from "@opc/shared/domain";
import { generateBuddyAvatar } from "./buddyAvatar";
import type { ImageService } from "./imageService";
import type { VideoService } from "./videoService";
import { BUDDY_AVATAR_ANIMATION_KEYS } from "@opc/shared/buddyAvatar";
import { ANIMATED_AVATAR_WEBP } from "../../../shared/test/fixtures/buddyAvatar";

function animationSetup() {
  const videos = {
    isImageToVideoAvailable: () => true,
    generateBytes: vi.fn<VideoService["generateBytes"]>().mockResolvedValue({
      ok: true,
      bytes: new Uint8Array([4, 5, 6]),
      mimeType: "video/mp4",
      providerId: "test",
      model: "test",
    }),
  };
  const processor = {
    isAvailable: vi.fn(async () => true),
    convert: vi.fn(
      async () => new Uint8Array(Buffer.from(ANIMATED_AVATAR_WEBP, "base64")),
    ),
  };
  return { videos, processor };
}

function setup(parameters: ImageModelCapabilities["parameters"] = {}) {
  const generateBytes = vi
    .fn<ImageService["generateBytes"]>()
    .mockResolvedValue({
      ok: true,
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "image/jpeg",
      model: "test",
    });
  return {
    isAvailable: () => true,
    getCapabilities: () => ({ parameters }),
    generateBytes,
  };
}

it("asks the model to invent a mascot when no description was provided", async () => {
  const images = setup({
    aspect_ratio: { type: "enum", values: ["1:1", "3:2"] },
  });
  expect(await generateBuddyAvatar(images, "   ", { animated: false })).toEqual(
    {
      ok: true,
      mimeType: "image/jpeg",
      base64: "AQID",
    },
  );
  expect(images.generateBytes).toHaveBeenCalledWith({
    prompt: expect.stringContaining("Invent"),
    options: { aspect_ratio: "1:1" },
  });
});

it("generates six genuine animation assets using the same character reference", async () => {
  const images = setup();
  const { videos, processor } = animationSetup();
  const result = await generateBuddyAvatar(images, "小狐狸", {
    videos,
    processor,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("generation failed");
  expect(Object.keys(result.animations!)).toEqual([
    ...BUDDY_AVATAR_ANIMATION_KEYS,
  ]);
  expect(images.generateBytes).toHaveBeenCalledTimes(1);
  expect(videos.generateBytes).toHaveBeenCalledTimes(6);
  expect(processor.convert).toHaveBeenCalledTimes(6);
  for (const [input] of videos.generateBytes.mock.calls) {
    expect(input.startImage).toEqual({
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "image/jpeg",
    });
    expect(input.generateAudio).toBe(false);
    expect(input.prompt).toContain("exact same character");
  }
  expect(videos.generateBytes.mock.calls[0]![0].prompt).toContain("blinks");
  expect(videos.generateBytes.mock.calls[2]![0].prompt).toContain(
    "types with both hands",
  );
});

it("generates a static avatar when no image-to-video model is configured", async () => {
  const images = setup();
  expect(await generateBuddyAvatar(images, "小狐狸")).toEqual({
    ok: true,
    mimeType: "image/jpeg",
    base64: "AQID",
    staticFallback: "video_unconfigured",
  });
  expect(images.generateBytes).toHaveBeenCalledTimes(1);
  expect(images.generateBytes.mock.calls[0]![0].prompt).toContain(
    "Square portrait",
  );
  expect(images.generateBytes.mock.calls[0]![0].prompt).not.toContain(
    "image-to-video",
  );
});

it("skips video and encoder requests for a text-only or unavailable video model", async () => {
  const images = setup();
  const { videos, processor } = animationSetup();
  videos.isImageToVideoAvailable = () => false;
  const result = await generateBuddyAvatar(images, "小狐狸", {
    videos,
    processor,
  });
  expect(result).toMatchObject({
    ok: true,
    staticFallback: "video_unconfigured",
  });
  expect(result).not.toHaveProperty("animations");
  expect(images.generateBytes).toHaveBeenCalledTimes(1);
  expect(videos.generateBytes).not.toHaveBeenCalled();
  expect(processor.isAvailable).not.toHaveBeenCalled();
  expect(processor.convert).not.toHaveBeenCalled();
});

it("does not use the video model when a static avatar is explicitly requested", async () => {
  const images = setup();
  const { videos, processor } = animationSetup();
  const availability = vi.spyOn(videos, "isImageToVideoAvailable");
  const result = await generateBuddyAvatar(images, "小狐狸", {
    animated: false,
    videos,
    processor,
  });
  expect(result).toEqual({ ok: true, mimeType: "image/jpeg", base64: "AQID" });
  expect(availability).not.toHaveBeenCalled();
  expect(videos.generateBytes).not.toHaveBeenCalled();
  expect(processor.isAvailable).not.toHaveBeenCalled();
});

it("still reports image generation failures when falling back to a static avatar", async () => {
  const images = setup();
  images.generateBytes.mockResolvedValueOnce({
    ok: false,
    error: "private details",
  });
  expect(await generateBuddyAvatar(images, "小狐狸")).toEqual({
    ok: false,
    error: "failed",
  });
  expect(images.generateBytes).toHaveBeenCalledTimes(1);
});

it("checks the encoder before paid image requests when a video model is available", async () => {
  const images = setup();
  const { videos, processor } = animationSetup();
  processor.isAvailable.mockResolvedValue(false);
  expect(await generateBuddyAvatar(images, "", { videos, processor })).toEqual({
    ok: false,
    error: "processor_unavailable",
  });
  expect(images.generateBytes).not.toHaveBeenCalled();
  expect(videos.generateBytes).not.toHaveBeenCalled();
});

it("stops after a failed video without retries or a partial success result", async () => {
  const images = setup();
  const { videos, processor } = animationSetup();
  videos.generateBytes.mockResolvedValueOnce({
    ok: false,
    error: "private details",
    mayBeBilled: true,
  });
  expect(await generateBuddyAvatar(images, "", { videos, processor })).toEqual({
    ok: false,
    error: "animation_failed",
  });
  expect(videos.generateBytes).toHaveBeenCalledTimes(1);
  expect(processor.convert).not.toHaveBeenCalled();
});

it("stops conversion failures and cancelled requests before generating further states", async () => {
  const images = setup();
  const { videos, processor } = animationSetup();
  processor.convert.mockRejectedValueOnce(new Error("not animated"));
  expect(await generateBuddyAvatar(images, "", { videos, processor })).toEqual({
    ok: false,
    error: "animation_failed",
  });
  expect(videos.generateBytes).toHaveBeenCalledTimes(1);
  const abort = new AbortController();
  abort.abort();
  await generateBuddyAvatar(images, "", {
    videos,
    processor,
    signal: abort.signal,
  });
  expect(images.generateBytes).toHaveBeenCalledTimes(1);
});

it("uses the user description and only requests a supported square size", async () => {
  const images = setup({
    size: { type: "enum", values: ["1024x1536", "1328*1328"] },
  });
  await generateBuddyAvatar(images, "戴围巾的小狐狸", { animated: false });
  expect(images.generateBytes).toHaveBeenCalledWith({
    prompt: expect.stringContaining("戴围巾的小狐狸"),
    options: { size: "1328*1328" },
  });
});

it("skips unconfigured models and filters unusable images and provider errors", async () => {
  const images = setup();
  expect(
    await generateBuddyAvatar({ ...images, isAvailable: () => false }, "", {
      animated: false,
    }),
  ).toEqual({ ok: false, error: "unconfigured" });
  expect(images.generateBytes).not.toHaveBeenCalled();
  images.generateBytes.mockResolvedValueOnce({
    ok: true,
    bytes: new Uint8Array([1]),
    mimeType: "image/svg+xml",
    model: "test",
  });
  expect(await generateBuddyAvatar(images, "", { animated: false })).toEqual({
    ok: false,
    error: "invalid",
  });
  images.generateBytes.mockResolvedValueOnce({
    ok: false,
    error: "private details",
  });
  expect(await generateBuddyAvatar(images, "", { animated: false })).toEqual({
    ok: false,
    error: "failed",
  });
});
