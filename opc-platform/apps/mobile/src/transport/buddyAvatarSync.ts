import { buddyAvatarDataUrl, parseBuddyAvatarImage } from '@opc/shared/buddyAvatar';
import type { RemoteOpcBridge } from './remoteOpcBridge';

type AvatarBridge = Pick<RemoteOpcBridge, 'call' | 'getState' | 'on' | 'subscribeState'>;

export function subscribeBuddyAvatar(
  bridge: AvatarBridge,
  setImage: (image: string | null) => void,
) {
  let hostId: string | null = null;
  let connectedEpoch: number | null = null;
  let latestRequest = 0;
  let currentImage: string | null = null;

  const update = (image: string | null) => {
    if (image === currentImage) return;
    currentImage = image;
    setImage(image);
  };

  const refresh = async () => {
    const connection = bridge.getState();
    if (!hostId || connection.phase !== 'connected' || connection.host?.hostId !== hostId) return;
    const request = ++latestRequest;
    try {
      const result = await bridge.call('avatar.get', undefined, {
        connectionEpoch: connection.connectionEpoch,
      });
      if (latestRequest !== request) return;
      if (result === null) {
        update(null);
        return;
      }
      const avatar = parseBuddyAvatarImage(result);
      if (avatar) update(buddyAvatarDataUrl(avatar));
    } catch {
      // 读失败时保留当前服务器的头像，下次重连或收到更新时再尝试。
    }
  };

  const stopEvents = bridge.on('avatar:changed', () => void refresh());
  const stopConnection = bridge.subscribeState((connection) => {
    const nextHostId = connection.phase === 'revoked' ? null : (connection.host?.hostId ?? null);
    if (nextHostId !== hostId) {
      hostId = nextHostId;
      connectedEpoch = null;
      latestRequest++;
      update(null);
    }
    if (connection.phase !== 'connected') {
      if (connectedEpoch !== null) latestRequest++;
      connectedEpoch = null;
      return;
    }
    if (connectedEpoch === connection.connectionEpoch) return;
    connectedEpoch = connection.connectionEpoch;
    void refresh();
  });

  return () => {
    latestRequest++;
    stopConnection();
    stopEvents();
  };
}
