import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { useMobileBuddyAvatar } from '../app/BuddyAvatarContext';
import { MobileBuddyMark } from './MobileBuddyMark';

vi.mock('../app/BuddyAvatarContext', () => ({ useMobileBuddyAvatar: vi.fn(() => null) }));

it('shows the default bear when the server has no avatar', () => {
  const html = renderToStaticMarkup(<MobileBuddyMark phase="working" />);
  expect(html).toContain('data-buddy-avatar="bear"');
  expect(html).toContain('working.webp');
});

it('uses the shared avatar for both the interactive header and static messages', () => {
  const url = 'data:image/png;base64,AQID';
  vi.mocked(useMobileBuddyAvatar).mockReturnValueOnce(url).mockReturnValueOnce(url);
  const header = renderToStaticMarkup(<MobileBuddyMark interactive fill listening />);
  const message = renderToStaticMarkup(<MobileBuddyMark size="xs" animated={false} />);
  expect(header).toContain('<button');
  expect(header).toContain('buddy-mark-listening');
  for (const html of [header, message]) {
    expect(html).toContain('data-buddy-avatar="custom"');
    expect(html).toContain(url);
    expect(html).toContain('rounded-full object-cover');
    expect(html).not.toContain('.webp');
  }
});
