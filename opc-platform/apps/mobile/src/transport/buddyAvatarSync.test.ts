import { expect, it, vi } from 'vitest';
import { subscribeBuddyAvatar } from './buddyAvatarSync';
import type { ConnectionSnapshot } from './remoteOpcBridge';
import { animatedAvatarFixture } from '../../../../packages/shared/test/fixtures/buddyAvatar';
import { buddyAvatarAnimationSources } from '@opc/shared/buddyAvatar';

const image = { mimeType: 'image/webp', base64: 'AQID' };
const url = 'data:image/webp;base64,AQID';

function setup() {
  let state = {
    phase: 'connected',
    host: { hostId: 'a' },
    connectionEpoch: 1,
  } as ConnectionSnapshot;
  let listener: ((next: ConnectionSnapshot) => void) | undefined;
  let changed: (() => void) | undefined;
  const call = vi.fn<() => Promise<unknown>>().mockResolvedValue(image);
  const apply = vi.fn();
  const stop = subscribeBuddyAvatar(
    {
      getState: () => state,
      call: call as Parameters<typeof subscribeBuddyAvatar>[0]['call'],
      subscribeState: (fn) => {
        listener = fn;
        fn(state);
        return () => {
          listener = undefined;
        };
      },
      on: (topic, fn) => {
        expect(topic).toBe('avatar:changed');
        changed = () => (fn as (payload: null) => void)(null);
        return () => {
          changed = undefined;
        };
      },
    },
    apply,
  );
  function connect(phase: ConnectionSnapshot['phase'], epoch: number, hostId = 'a') {
    state = { ...state, phase, connectionEpoch: epoch, host: { ...state.host!, hostId } };
    listener?.(state);
  }
  return { apply, call, stop, connect, changed: () => changed?.() };
}

it('refreshes on connect, change and reconnect, keeping the last image while offline', async () => {
  const { apply, call, connect, changed } = setup();
  await Promise.resolve();
  expect(call).toHaveBeenCalledWith('avatar.get', undefined, { connectionEpoch: 1 });
  expect(apply).toHaveBeenCalledWith(url);
  connect('connected', 1);
  expect(call).toHaveBeenCalledTimes(1);
  call.mockResolvedValueOnce({ ...image, base64: 'BAUG' });
  changed();
  await Promise.resolve();
  connect('offline', 1);
  expect(apply).toHaveBeenLastCalledWith('data:image/webp;base64,BAUG');
  connect('connected', 2);
  await Promise.resolve();
  expect(apply).toHaveBeenLastCalledWith(url);
  call.mockResolvedValueOnce(null);
  changed();
  await Promise.resolve();
  expect(apply).toHaveBeenLastCalledWith(null);
});

it('synchronizes complete character animations and clears them on a server change', async () => {
  const { apply, call, connect, changed, stop } = setup();
  await Promise.resolve();
  const avatar = animatedAvatarFixture();
  call.mockResolvedValue(avatar);
  changed();
  await Promise.resolve();
  expect(apply).toHaveBeenLastCalledWith(
    'data:image/png;base64,AQID',
    buddyAvatarAnimationSources(avatar),
  );
  const count = apply.mock.calls.length;
  changed();
  await Promise.resolve();
  expect(apply).toHaveBeenCalledTimes(count);
  connect('connected', 2, 'other');
  expect(apply).toHaveBeenLastCalledWith(null);
  stop();
});

it('ignores malformed data, failed reads and results from a previous host', async () => {
  const { apply, call, connect, changed } = setup();
  await Promise.resolve();
  call.mockRejectedValueOnce(new Error('unavailable'));
  changed();
  await Promise.resolve();
  call.mockResolvedValueOnce({ ...image, base64: '!!!' });
  changed();
  await Promise.resolve();
  expect(apply).toHaveBeenCalledTimes(1);
  changed();
  call.mockResolvedValueOnce(null);
  connect('connected', 2, 'b');
  await Promise.resolve();
  expect(apply.mock.calls).toEqual([[url], [null]]);
  changed();
  await Promise.resolve();
  connect('revoked', 2, 'b');
  expect(apply.mock.calls).toEqual([[url], [null], [url], [null]]);
});

it('ignores superseded requests and unsubscribes on cleanup', async () => {
  const { apply, call, changed, stop } = setup();
  call.mockResolvedValueOnce({ ...image, base64: 'BAUG' });
  changed();
  await Promise.resolve();
  changed();
  stop();
  changed();
  await Promise.resolve();
  expect(call).toHaveBeenCalledTimes(3);
  expect(apply.mock.calls).toEqual([['data:image/webp;base64,BAUG']]);
});
