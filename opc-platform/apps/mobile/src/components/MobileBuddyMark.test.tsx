import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { useMobileBuddyAvatar } from '../app/BuddyAvatarContext';
import { MobileBuddyMark } from './MobileBuddyMark';
import {
  BUDDY_AVATAR_ANIMATION_KEYS,
  type BuddyAvatarAnimationSources,
} from '@opc/shared/buddyAvatar';

const animations = Object.fromEntries(
  BUDDY_AVATAR_ANIMATION_KEYS.map((key) => [key, 'https://avatar.test/' + key + '.webp']),
) as BuddyAvatarAnimationSources;

it.each(BUDDY_AVATAR_ANIMATION_KEYS)(
  'plays the generated %s animation and uses the poster for static messages',
  (clip) => {
    const avatar = { image: 'https://avatar.test/poster.png', animations };
    vi.mocked(useMobileBuddyAvatar).mockReturnValueOnce(avatar).mockReturnValueOnce(avatar);
    const active = renderToStaticMarkup(<MobileBuddyMark clipOverride={clip} />);
    const still = renderToStaticMarkup(<MobileBuddyMark clipOverride={clip} animated={false} />);
    expect(active).toContain('src="' + animations[clip] + '"');
    expect(active).toContain('animation:none');
    expect(still).toContain('src="' + avatar.image + '"');
    expect(still).not.toContain('src="' + animations[clip] + '"');
  },
);

vi.mock('../app/BuddyAvatarContext', () => ({
  useMobileBuddyAvatar: vi.fn(() => null),
}));

it('shows the default bear when the server has no avatar', () => {
  const html = renderToStaticMarkup(<MobileBuddyMark phase="working" />);
  expect(html).toContain('data-buddy-avatar="bear"');
  expect(html).toContain('working.webp');
  expect(html).toContain('data-buddy-clip="working"');
});

it('uses the shared avatar for both the interactive header and static messages', () => {
  const url = 'data:image/png;base64,AQID';
  vi.mocked(useMobileBuddyAvatar)
    .mockReturnValueOnce({ image: url })
    .mockReturnValueOnce({ image: url });
  const header = renderToStaticMarkup(<MobileBuddyMark interactive fill listening />);
  const message = renderToStaticMarkup(<MobileBuddyMark size="xs" animated={false} />);
  expect(header).toContain('<button');
  expect(header).toContain('buddy-mark-listening');
  expect(header).not.toContain('buddy-custom-motion');
  expect(header).toContain('transform:none');
  expect(message).toContain('data-buddy-clip="static"');
  for (const html of [header, message]) {
    expect(html).toContain('data-buddy-avatar="custom"');
    expect(html).toContain(url);
    expect(html).toContain('rounded-full object-cover');
    expect(html).not.toContain('.webp');
  }
});

it('keeps a legacy static image still without inventing character actions', () => {
  vi.mocked(useMobileBuddyAvatar).mockReturnValueOnce({ image: 'data:image/png;base64,AQID' });
  const html = renderToStaticMarkup(<MobileBuddyMark clipOverride="waiting_user" />);
  expect(html).toContain('data-buddy-clip="waiting_user"');
  expect(html).not.toContain('buddy-custom-motion');
  expect(html).toContain('animation:none');
});
