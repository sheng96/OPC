import { AVATAR_IMAGE_LIMIT } from "@opc/shared/buddyAvatar";
import type { AvatarGenerationResult } from "@opc/shared/desktopTransport";
import type { ImageService } from "./imageService";

export async function generateBuddyAvatar(
  images: Pick<
    ImageService,
    "isAvailable" | "getCapabilities" | "generateBytes"
  >,
  description: string,
): Promise<AvatarGenerationResult> {
  try {
    if (!images.isAvailable()) return { ok: false, error: "unconfigured" };
    const parameters = images.getCapabilities()?.parameters;
    const size = parameters?.size?.values?.find((value) =>
      /^(\d+)[x*]\1$/.test(value),
    );
    const result = await images.generateBytes({
      prompt: [
        "Design a single friendly original avatar for Buddy, a personal AI companion.",
        description.trim() ||
          "Invent a playful new mascot with a distinctive silhouette, colors and personality. Surprise me.",
        "Square portrait, centered expressive face, clean contrasting background, readable at 32px.",
        "Keep the entire head inside a circular safe area with margin. No border, lettering, logo or watermark.",
      ].join("\n"),
      options: parameters?.aspect_ratio?.values?.includes("1:1")
        ? { aspect_ratio: "1:1" }
        : size
          ? { size }
          : {},
    });
    if (!result.ok) return { ok: false, error: "failed" };
    const { bytes, mimeType } = result;
    if (
      !bytes.length ||
      bytes.length > AVATAR_IMAGE_LIMIT ||
      (mimeType !== "image/png" &&
        mimeType !== "image/jpeg" &&
        mimeType !== "image/webp")
    ) {
      return { ok: false, error: "invalid" };
    }
    return {
      ok: true,
      mimeType,
      base64: Buffer.from(bytes).toString("base64"),
    };
  } catch {
    // 供应商报错可能含有请求详情，客户端只接收固定的错误类别。
    return { ok: false, error: "failed" };
  }
}
