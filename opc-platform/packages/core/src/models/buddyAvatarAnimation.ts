import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AVATAR_ANIMATION_LIMIT, isAnimatedBuddyWebP } from '@opc/shared/buddyAvatar';

const runFile = promisify(execFile);

export interface BuddyAvatarAnimationProcessor {
  isAvailable(): Promise<boolean>;
  convert(video: Uint8Array, signal?: AbortSignal): Promise<Uint8Array>;
}

export class FfmpegBuddyAvatarAnimationProcessor implements BuddyAvatarAnimationProcessor {
  constructor(private readonly executable = process.env.BUDDY_FFMPEG_PATH?.trim() || 'ffmpeg') {}

  async isAvailable(): Promise<boolean> {
    try {
      const { stdout } = await runFile(this.executable, ['-hide_banner', '-encoders'], {
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      return stdout.includes('libwebp_anim');
    } catch {
      return false;
    }
  }

  async convert(video: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
    signal?.throwIfAborted();
    const root = path.resolve(tmpdir());
    const dir = await mkdtemp(path.join(root, 'buddy-avatar-animation-'));
    try {
      const input = path.join(dir, 'source.video');
      const output = path.join(dir, 'animation.webp');
      await writeFile(input, video);
      await runFile(
        this.executable,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-nostdin',
          '-threads',
          '2',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          input,
          '-vf',
          'fps=24,scale=256:256:force_original_aspect_ratio=increase,crop=256:256',
          '-an',
          '-c:v',
          'libwebp_anim',
          '-q:v',
          '72',
          '-compression_level',
          '4',
          '-loop',
          '0',
          '-y',
          output,
        ],
        { timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true, signal },
      );
      const bytes = await readFile(output);
      if (bytes.length > AVATAR_ANIMATION_LIMIT || !isAnimatedBuddyWebP(bytes)) {
        throw new Error('生成结果没有有效的多帧角色动画');
      }
      return bytes;
    } finally {
      // 仅清理本次创建的临时目录。
      if (path.dirname(dir) === root && path.basename(dir).startsWith('buddy-avatar-animation-')) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
}
