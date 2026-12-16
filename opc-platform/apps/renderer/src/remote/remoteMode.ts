import type { ConnectionSnapshot } from '../../../mobile/src/transport/remoteOpcBridge';
export function canRunRemoteDesktop(connection: Pick<ConnectionSnapshot, 'phase' | 'tier' | 'connectionEpoch'>, readyEpoch: number | null): boolean {
  return connection.phase === 'connected' && connection.tier === 'desktop' && readyEpoch === connection.connectionEpoch;
}
