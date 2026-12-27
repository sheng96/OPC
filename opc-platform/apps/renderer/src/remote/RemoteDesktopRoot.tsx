import { useEffect, useMemo, useState } from 'react';
import { App } from '@/app/App';
import { bootstrap } from '@/app/bootstrap';
import { setBuddyAvatarImage } from '@/shared/prefs/buddyAvatar';
import { subscribeBuddyAvatar } from '../../../mobile/src/transport/buddyAvatarSync';
import { RemoteOpcBridge } from '../../../mobile/src/transport/remoteOpcBridge';
import { loadPairedHost } from '../../../mobile/src/transport/endpointManager';
import { ServerConnection, ServerContext } from './ServerConnection';
import { createRemoteDesktopBridge } from './createRemoteDesktopBridge';
import { DesktopRpcTransport, type LocalDesktopBridge } from './desktopRpcTransport';
import { canRunRemoteDesktop } from './remoteMode';

function requireLocalBridge(): LocalDesktopBridge {
  const local = window.opcRemoteLocal;
  if (!local) throw new Error('未检测到 Buddy Remote 本机窗口桥，请使用独立客户端启动。');
  return local;
}

export function RemoteDesktopRoot() {
  const remote = useMemo(() => new RemoteOpcBridge(), []);
  const rpc = useMemo(() => new DesktopRpcTransport(remote, window.opcRemoteLocal), [remote]);
  const [connection, setConnection] = useState(() => remote.getState());
  const [readyEpoch, setReadyEpoch] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const stop = subscribeBuddyAvatar(remote, setBuddyAvatarImage);
    return () => {
      stop();
      setBuddyAvatarImage(null);
    };
  }, [remote]);

  useEffect(() => {
    const unsubscribe = remote.subscribeState(setConnection);
    const host = loadPairedHost();
    if (host) void remote.connect(host).catch(err => setError(String(err)));
    const online = () => remote.setNetworkStatus({ connected: navigator.onLine, connectionType: 'unknown' });
    const visibility = () => remote.setAppLifecycle(!document.hidden);
    window.addEventListener('online', online); window.addEventListener('offline', online);
    document.addEventListener('visibilitychange', visibility); online();
    return () => { unsubscribe(); rpc.dispose(); remote.disconnect(); window.removeEventListener('online', online); window.removeEventListener('offline', online); document.removeEventListener('visibilitychange', visibility); };
  }, [remote, rpc]);

  useEffect(() => {
    if (connection.phase !== 'connected' || connection.tier !== 'desktop') { setReadyEpoch(null); return; }
    let stopLocalCapabilities: (() => void) | null = null;
    try {
      // Only install the business data layer after mutual authentication and server-granted desktop authorization.
      window.opc = createRemoteDesktopBridge(rpc, requireLocalBridge());
      stopLocalCapabilities = rpc.startLocalCapabilities();
      bootstrap(); setReadyEpoch(connection.connectionEpoch); setError(null);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    return () => { stopLocalCapabilities?.(); };
  }, [connection.phase, connection.tier, connection.connectionEpoch, rpc]);

  const ready = canRunRemoteDesktop(connection, readyEpoch);
  return (
    <ServerContext.Provider value={{ remote, connection }}>
      {ready ? <App /> : (
        <div className="fixed inset-0 flex flex-col justify-center overflow-auto bg-app p-6">
          {error && <p role="alert" className="text-center text-red-500">{error}</p>}
          <div className="mx-auto w-full max-w-lg">
            <ServerConnection />
          </div>
        </div>
      )}
    </ServerContext.Provider>
  );
}
