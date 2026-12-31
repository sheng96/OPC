import {
  AVATAR_IMAGE_LIMIT,
  BUDDY_AVATAR_ANIMATION_KEYS,
  parseBuddyAvatarImage,
  type BuddyAvatarAnimationKey,
  type BuddyAvatarImage,
} from "@opc/shared/buddyAvatar";
import type { AvatarGenerationResult } from "@opc/shared/desktopTransport";
import type { ImageService } from "./imageService";
import type { VideoService } from "./videoService";
import type { BuddyAvatarAnimationProcessor } from "./buddyAvatarAnimation";

const ACTIONS: Record<BuddyAvatarAnimationKey, string> = {
  idle: "The character naturally blinks, looks around attentively, and makes a small friendly hand wave.",
  thinking:
    "The character touches its chin, looks up thoughtfully, and then makes a small understanding nod.",
  working:
    "The character actively types with both hands on a small laptop, looking between its screen and keyboard.",
  waiting_user:
    "The character stops its work, looks at the viewer expectantly, and raises one hand to invite a response.",
  completed:
    "The character smiles broadly, raises both arms in a happy celebration, and gives a thumbs up.",
  error:
    "The character looks puzzled, scratches its head with one hand, and gives a gentle apologetic expression.",
};

export async function generateBuddyAvatar(
  images: Pick<
    ImageService,
    "isAvailable" | "getCapabilities" | "generateBytes"
  >,
  description: string,
  options: {
    animated?: boolean;
    videos?: Pick<VideoService, "isImageToVideoAvailable" | "generateBytes">;
    processor?: BuddyAvatarAnimationProcessor;
    signal?: AbortSignal;
  } = {},
): Promise<AvatarGenerationResult> {
  const requestedAnimation = options.animated !== false;
  let animated = requestedAnimation;
  const { videos, processor, signal } = options;
  try {
    if (!images.isAvailable()) return { ok: false, error: "unconfigured" };
    // 缺少图生视频模型时继续生成静态头像，不要求用户额外配置模型。
    animated = requestedAnimation && Boolean(videos?.isImageToVideoAvailable());
    if (animated && (!processor || !(await processor.isAvailable())))
      return { ok: false, error: "processor_unavailable" };
    signal?.throwIfAborted();
    const poster = await generateBuddyAvatarImage(
      images,
      description,
      animated,
      signal,
    );
    if (!poster.ok) return poster;
    if (!animated) {
      return requestedAnimation
        ? { ...poster, staticFallback: "video_unconfigured" }
        : poster;
    }
    const bytes = new Uint8Array(Buffer.from(poster.base64, "base64"));
    const animations = {} as NonNullable<BuddyAvatarImage["animations"]>;
    // 每段都使用同一张参考图，串行执行并在失败后停止，避免自动重试造成重复计费。
    for (const key of BUDDY_AVATAR_ANIMATION_KEYS) {
      signal?.throwIfAborted();
      const video = await videos!.generateBytes({
        startImage: { bytes, mimeType: poster.mimeType },
        prompt: [
          "Animate the exact same character shown in the reference image, preserving its identity, facial features, outfit, colors, proportions and background.",
          description.trim(),
          ACTIONS[key],
          "Use natural articulated body, hand, head and facial motion. Locked camera. Keep the character centered and fully inside the central square safe area. Start and finish in the reference pose for a gentle loop. No camera motion, whole-image translation, zoom, image wobble, morphing, text, status rings, overlays, audio or music.",
        ]
          .filter(Boolean)
          .join("\n"),
        generateAudio: false,
        ...(signal ? { signal } : {}),
      });
      if (!video.ok) return { ok: false, error: "animation_failed" };
      const clip = await processor!.convert(video.bytes, signal);
      animations[key] = {
        mimeType: "image/webp",
        base64: Buffer.from(clip).toString("base64"),
      };
    }
    const avatar = parseBuddyAvatarImage({ ...poster, animations });
    return avatar ? { ok: true, ...avatar } : { ok: false, error: "invalid" };
  } catch {
    return { ok: false, error: animated ? "animation_failed" : "failed" };
  }
}

async function generateBuddyAvatarImage(
  images: Pick<
    ImageService,
    "isAvailable" | "getCapabilities" | "generateBytes"
  >,
  description: string,
  animated: boolean,
  signal?: AbortSignal,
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
        animated
          ? "Create one neutral character reference portrait for image-to-video animation. Show the head, upper body and both hands. Keep the entire character centered inside the middle 65% of a square frame with room for gestures. Simple clean background, no props covering the face or hands."
          : "Square portrait, centered expressive face, clean contrasting background, readable at 32px.",
        "Keep the entire head inside a circular safe area with margin. No border, lettering, logo or watermark.",
      ].join("\n"),
      options: parameters?.aspect_ratio?.values?.includes("1:1")
        ? { aspect_ratio: "1:1" }
        : size
          ? { size }
          : {},
      ...(signal ? { signal } : {}),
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
