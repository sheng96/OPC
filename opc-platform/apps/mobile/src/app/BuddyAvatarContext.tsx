import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { subscribeBuddyAvatar } from '../transport/buddyAvatarSync';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';

const BuddyAvatarContext = createContext<string | null>(null);

export function BuddyAvatarProvider({
  bridge,
  children,
}: {
  bridge: RemoteOpcBridge;
  children: ReactNode;
}) {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => subscribeBuddyAvatar(bridge, setImage), [bridge]);
  return <BuddyAvatarContext.Provider value={image}>{children}</BuddyAvatarContext.Provider>;
}

export function useMobileBuddyAvatar(): string | null {
  return useContext(BuddyAvatarContext);
}
