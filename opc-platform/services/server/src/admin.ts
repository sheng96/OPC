import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RemoteGatewayServer } from '@opc/core/remote/remoteGatewayServer';
import type { RemoteCapabilityTier } from '@opc/remote-protocol';

// 权限默认值会让用户误以为自己已授权电脑，因此命令行必须显式指定。
function requireTier(command: string, tier: string | undefined): RemoteCapabilityTier {
  if (tier === 'standard' || tier === 'desktop') return tier;
  throw new Error(`${command} 必须指定权限：${command} <ID> desktop 或 standard`);
}

async function manage(gateway: RemoteGatewayServer, command: string, id: string, tier?: string) {
  switch (command) {
    case 'pair': {
      const { manualCode, expiresAt } = await gateway.createPairingSession();
      return { manualCode, expiresAt: new Date(expiresAt) };
    }
    case 'list': {
      const { devices, pendingPairings } = gateway.getStatus();
      return {
        devices: devices.map(({ id, name, platform, tier, online }) => ({ id, name, platform, tier, online })),
        pendingPairings,
      };
    }
    case 'approve': {
      const granted = requireTier('approve', tier);
      return { ok: gateway.approvePairing(id, granted) };
    }
    case 'setTier': {
      const next = requireTier('setTier', tier);
      gateway.setDeviceTier(id, next);
      return { ok: true };
    }
    case 'reject': return { ok: gateway.rejectPairing(id) };
    case 'revoke': return { ok: await gateway.revokeDevice(id) };
    default: throw new Error('unknown command');
  }
}

// Container-local control only. A random port and per-boot capability keep this off the public gateway.
export async function startAdmin(gateway: RemoteGatewayServer) {
  const token = randomBytes(32).toString('hex');
  const server = createServer((req, res) => {
    if (req.method !== 'POST' || req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(403).end();
      return;
    }
    const [, command = '', id = '', tier] = (req.url ?? '').split('/');
    void Promise.resolve().then(() => manage(gateway, command, decodeURIComponent(id), tier)).then(
      (result) => res.end(JSON.stringify(result)),
      (error) => {
        const message = error instanceof Error ? error.message : String(error);
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: message }));
      },
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('admin unavailable');
  writeFileSync(path.join(tmpdir(), 'buddy-admin.json'), JSON.stringify({ token, port: address.port }), { mode: 0o600 });
  return server;
}
