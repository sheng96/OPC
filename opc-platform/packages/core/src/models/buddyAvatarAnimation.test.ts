import { expect, it } from 'vitest';
import { FfmpegBuddyAvatarAnimationProcessor } from './buddyAvatarAnimation';

it('reports an unavailable encoder without claiming video conversion succeeded', async () => {
  const processor = new FfmpegBuddyAvatarAnimationProcessor('buddy-ffmpeg-that-does-not-exist');
  expect(await processor.isAvailable()).toBe(false);
  await expect(processor.convert(new Uint8Array([1, 2, 3]))).rejects.toThrow();
});

it('does not start a converter for an already cancelled generation', async () => {
  const abort = new AbortController();
  abort.abort(new Error('cancelled'));
  const processor = new FfmpegBuddyAvatarAnimationProcessor('buddy-ffmpeg-that-does-not-exist');
  await expect(processor.convert(new Uint8Array(), abort.signal)).rejects.toThrow('cancelled');
});
