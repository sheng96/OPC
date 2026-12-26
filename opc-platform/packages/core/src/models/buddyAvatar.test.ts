import { expect, it, vi } from "vitest";
import type { ImageModelCapabilities } from "@opc/shared/domain";
import { generateBuddyAvatar } from "./buddyAvatar";
import type { ImageService } from "./imageService";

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
  expect(await generateBuddyAvatar(images, "   ")).toEqual({
    ok: true,
    mimeType: "image/jpeg",
    base64: "AQID",
  });
  expect(images.generateBytes).toHaveBeenCalledWith({
    prompt: expect.stringContaining("Invent"),
    options: { aspect_ratio: "1:1" },
  });
});

it("uses the user description and only requests a supported square size", async () => {
  const images = setup({
    size: { type: "enum", values: ["1024x1536", "1328*1328"] },
  });
  await generateBuddyAvatar(images, "戴围巾的小狐狸");
  expect(images.generateBytes).toHaveBeenCalledWith({
    prompt: expect.stringContaining("戴围巾的小狐狸"),
    options: { size: "1328*1328" },
  });
});

it("skips unconfigured models and filters unusable images and provider errors", async () => {
  const images = setup();
  expect(
    await generateBuddyAvatar({ ...images, isAvailable: () => false }, ""),
  ).toEqual({ ok: false, error: "unconfigured" });
  expect(images.generateBytes).not.toHaveBeenCalled();
  images.generateBytes.mockResolvedValueOnce({
    ok: true,
    bytes: new Uint8Array([1]),
    mimeType: "image/svg+xml",
    model: "test",
  });
  expect(await generateBuddyAvatar(images, "")).toEqual({
    ok: false,
    error: "invalid",
  });
  images.generateBytes.mockResolvedValueOnce({
    ok: false,
    error: "private details",
  });
  expect(await generateBuddyAvatar(images, "")).toEqual({
    ok: false,
    error: "failed",
  });
});
