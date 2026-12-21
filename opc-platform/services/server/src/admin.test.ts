import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RemoteGatewayServer } from '@opc/core/remote/remoteGatewayServer';
import { startAdmin } from './admin';

const adminInfoPath = path.join(tmpdir(), 'buddy-admin.json');

function fakeGateway() {
  return {
    createPairingSession: vi.fn(),
    getStatus: vi.fn(() => ({ devices: [], pendingPairings: [] })),
    approvePairing: vi.fn(() => true),
    rejectPairing: vi.fn(() => true),
    revokeDevice: vi.fn(() => true),
    setDeviceTier: vi.fn(),
  };
}

async function callAdmin(port: number, token: string, command: string) {
  const res = await fetch(`http://127.0.0.1:${port}/${command}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, json: (await res.json()) as { ok: boolean; error?: string } };
}

describe('admin control endpoint', () => {
  let close: (() => Promise<void>) | null = null;

  afterEach(async () => {
    await close?.();
    close = null;
    await rm(adminInfoPath, { force: true });
  });

  it('requires an explicit tier for approve and setTier, and applies the granted permission', async () => {
    const gateway = fakeGateway();
    const server = await startAdmin(gateway as unknown as RemoteGatewayServer);
    close = () => new Promise<void>((resolve) => server.close(() => resolve()));
    const { port, token } = JSON.parse(await readFile(adminInfoPath, 'utf8')) as { port: number; token: string };

    const missingTier = await callAdmin(port, token, 'approve/req-1/');
    expect(missingTier.status).toBe(400);
    expect(missingTier.json.error).toContain('desktop');
    expect(gateway.approvePairing).not.toHaveBeenCalled();

    const approved = await callAdmin(port, token, 'approve/req-1/desktop');
    expect(approved).toEqual({ status: 200, json: { ok: true } });
    expect(gateway.approvePairing).toHaveBeenCalledWith('req-1', 'desktop');

    const missingSetTier = await callAdmin(port, token, 'setTier/dev-1/');
    expect(missingSetTier.status).toBe(400);
    expect(gateway.setDeviceTier).not.toHaveBeenCalled();

    const granted = await callAdmin(port, token, 'setTier/dev-1/desktop');
    expect(granted).toEqual({ status: 200, json: { ok: true } });
    expect(gateway.setDeviceTier).toHaveBeenCalledWith('dev-1', 'desktop');
  });
});
