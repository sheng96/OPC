import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { subscribeBuddyAvatar } from '../transport/buddyAvatarSync';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';
import type { BuddyAvatarSources } from '@opc/shared/buddyAvatar';

const BuddyAvatarContext = createContext<BuddyAvatarSources | null>(null);

export function BuddyAvatarProvider({
  bridge,
  children,
}: {
  bridge: RemoteOpcBridge;
  children: ReactNode;
}) {
  const [avatar, setAvatar] = useState<BuddyAvatarSources | null>(null);
  useEffect(
    () =>
      subscribeBuddyAvatar(bridge, (image, animations) => {
        setAvatar(image ? { image, ...(animations ? { animations } : {}) } : null);
      }),
    [bridge],
  );
  return <BuddyAvatarContext.Provider value={avatar}>{children}</BuddyAvatarContext.Provider>;
}

export function useMobileBuddyAvatar(): BuddyAvatarSources | null {
  return useContext(BuddyAvatarContext);
}
