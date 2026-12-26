import { afterEach, expect, it, vi } from 'vitest';
import { parseBuddyAvatar, resetBuddyAvatar, saveBuddyAvatar, useBuddyAvatar } from './buddyAvatar';

afterEach(() => {
  useBuddyAvatar.setState(useBuddyAvatar.getInitialState());
  vi.unstubAllGlobals();
});

it('falls back to the polar bear for missing, unknown or unsafe avatars', () => {
  for (const raw of [
    null,
    '{',
    'null',
    '{"kind":"unknown"}',
    '{"kind":"custom","image":"https://example.com/img"}',
  ]) {
    expect(parseBuddyAvatar(raw)).toEqual({ kind: 'bear', image: null });
  }
});

it('keeps the custom thumbnail when switching to a preset and clears it on reset', () => {
  const setItem = vi.fn();
  const removeItem = vi.fn();
  vi.stubGlobal('localStorage', { setItem, removeItem });
  const image = 'data:image/webp;base64,QUJD';
  saveBuddyAvatar({ kind: 'custom', image });
  expect(parseBuddyAvatar(setItem.mock.calls[0]![1])).toEqual({ kind: 'custom', image });
  saveBuddyAvatar({ kind: 'cat', image });
  expect(parseBuddyAvatar(setItem.mock.calls[1]![1])).toEqual({ kind: 'cat', image });
  resetBuddyAvatar();
  expect(removeItem).toHaveBeenCalledWith(setItem.mock.calls[0]![0]);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'bear', image: null });
});

it('keeps the current avatar when local storage is full', () => {
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw new Error('quota');
    },
  });
  expect(() => saveBuddyAvatar({ kind: 'rabbit', image: null })).toThrow('quota');
  expect(useBuddyAvatar.getState().kind).toBe('bear');
});
