import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BuddyMark } from './BuddyMark';
import {
  BUDDY_AVATAR_ANIMATION_KEYS,
  type BuddyAvatarAnimationSources,
} from '@opc/shared/buddyAvatar';

const animations = Object.fromEntries(
  BUDDY_AVATAR_ANIMATION_KEYS.map((key) => [key, 'https://avatar.test/' + key + '.webp']),
) as BuddyAvatarAnimationSources;

it.each(BUDDY_AVATAR_ANIMATION_KEYS)('plays the generated %s character animation', (clip) => {
  const avatar = { kind: 'custom' as const, image: 'https://avatar.test/poster.png', animations };
  const html = renderToStaticMarkup(<BuddyMark avatar={avatar} clipOverride={clip} />);
  expect(html).toContain('src="' + animations[clip] + '"');
  expect(html).not.toContain('buddy-pet');
  expect(html).not.toContain('buddy-custom-motion');
  expect(html).toContain('animation:none');
  const still = renderToStaticMarkup(
    <BuddyMark avatar={avatar} clipOverride={clip} animated={false} />,
  );
  expect(still).toContain('src="' + avatar.image + '"');
  expect(still).not.toContain('src="' + animations[clip] + '"');
});

it('selects the matching bear animation for the live visual state', () => {
  const html = renderToStaticMarkup(<BuddyMark clipOverride="waiting_user" />);
  expect(html).toContain('data-buddy-clip="waiting_user"');
  expect(html).toContain('waiting_user.webp');
});

it('keeps a legacy custom image still without inventing character actions', () => {
  const image = 'data:image/png;base64,AQID';
  const html = renderToStaticMarkup(
    <BuddyMark avatar={{ kind: 'custom', image }} clipOverride="searching" />,
  );
  expect(html).toContain('data-buddy-avatar="custom"');
  expect(html).toContain('data-buddy-clip="searching"');
  expect(html).not.toContain('buddy-custom-motion');
  expect(html).toContain('transform:none');
  expect(html).toContain('animation:none');
  expect(html).toContain(image);
  expect(html).not.toContain('buddy-pet');
});

it('keeps static avatars out of the animated state selectors', () => {
  const html = renderToStaticMarkup(<BuddyMark animated={false} clipOverride="completed" />);
  expect(html).toContain('data-buddy-clip="static"');
  expect(html).toContain('buddy-mark-static');
  expect(html).toContain('static.webp');
});
