import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBuddyAvatar } from '@/shared/prefs/buddyAvatar';
import { generateAvatar } from './generateAvatar';

const request = async () => ({ ok: true, base64: 'QUJD', mimeType: 'image/jpeg' }) as const;
const image = 'data:image/webp;base64,QUJD';
const setItem = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', { setItem });
  setItem.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  useBuddyAvatar.setState(useBuddyAvatar.getInitialState());
});

it('automatically applies the thumbnail and returns the prior avatar for undo', async () => {
  const previous = useBuddyAvatar.getState();
  const thumbnail = vi.fn(async (blob: Blob) => {
    expect(blob.type).toBe('image/jpeg');
    expect(await blob.text()).toBe('ABC');
    return image;
  });
  const result = await generateAvatar(request, thumbnail, () => true);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'custom', image });
  expect(result).toEqual({ previous, applied: useBuddyAvatar.getState() });
  expect(setItem).toHaveBeenCalledOnce();
});

it('discards a late result after closing or changing the avatar elsewhere', async () => {
  let open = true;
  const closed = await generateAvatar(
    request,
    async () => {
      open = false;
      return image;
    },
    () => open,
  );
  expect(closed).toBe('closed');
  const changed = await generateAvatar(
    request,
    async () => {
      useBuddyAvatar.setState({ kind: 'rabbit' });
      return image;
    },
    () => true,
  );
  expect(changed).toBe('changed');
  expect(useBuddyAvatar.getState().kind).toBe('rabbit');
  expect(setItem).not.toHaveBeenCalled();
});

it('keeps the current avatar on network, decode and storage failures', async () => {
  const fail = async () => {
    throw new Error('failure');
  };
  expect(await generateAvatar(fail, fail, () => true)).toBe('failed');
  expect(await generateAvatar(request, fail, () => true)).toBe('invalid');
  expect(setItem).not.toHaveBeenCalled();
  setItem.mockImplementationOnce(() => {
    throw new Error('quota');
  });
  expect(
    await generateAvatar(
      request,
      async () => image,
      () => true,
    ),
  ).toBe('saveError');
  expect(useBuddyAvatar.getState().kind).toBe('bear');
});
