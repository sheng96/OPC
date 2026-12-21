import { describe, expect, it, vi } from 'vitest';
import { decodeDesktopValue } from '@opc/shared/desktopTransport';
import { LocalCapabilityHub, type LocalCapabilityDevice } from './localCapabilityHub';

function createGateway(devices: LocalCapabilityDevice[]) {
  const events: Array<{ deviceId: string; topic: string; payload: unknown }> = [];
  return {
    events,
    gateway: {
      sendDeviceEvent: (deviceId: string, topic: 'server:event', payload: unknown) => {
        events.push({ deviceId, topic, payload });
      },
      listConnectedDevices: () => devices,
    },
  };
}

describe('LocalCapabilityHub', () => {
  it('仅在存在 desktop 设备时发送请求并等待响应', async () => {
    const { gateway, events } = createGateway([
      { deviceId: 'phone', deviceName: 'Phone', tier: 'standard' },
      { deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' },
    ]);
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 1000 });
    const promise = hub.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } });
    expect(events).toHaveLength(1);
    expect(events[0]?.deviceId).toBe('desktop-1');
    const payload = events[0]?.payload as { channel: string; payload: unknown };
    expect(payload.channel).toBe('localCapability:request');
    const request = decodeDesktopValue(payload.payload) as { requestId: string; capability: string; action: string; args: { url: string } };
    expect(request).toMatchObject({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } });
    hub.handleResponse(request.requestId, { requestId: request.requestId, ok: true, result: { opened: true } });
    await expect(promise).resolves.toEqual({ opened: true });
  });

  it('没有桌面客户端时直接拒绝', async () => {
    const { gateway } = createGateway([{ deviceId: 'phone', deviceName: 'Phone', tier: 'standard' }]);
    const hub = new LocalCapabilityHub(gateway);
    await expect(hub.invoke({ capability: 'browser', action: 'open' })).rejects.toThrow('没有已连接的桌面客户端');
  });

  it('透传客户端错误并在超时后清理等待', async () => {
    const { gateway, events } = createGateway([{ deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' }]);
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 20 });
    const failing = hub.invoke({ capability: 'browser', action: 'snapshot' });
    const request = decodeDesktopValue((events[0]?.payload as { payload: unknown }).payload) as { requestId: string };
    hub.handleResponse(request.requestId, { ok: false, error: '本机能力未开启' });
    await expect(failing).rejects.toThrow('本机能力未开启');

    vi.useFakeTimers();
    try {
      const timed = hub.invoke({ capability: 'browser', action: 'snapshot' });
      const rejection = expect(timed).rejects.toThrow('本机能力调用超时');
      await vi.advanceTimersByTimeAsync(25);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispose 会拒绝所有挂起请求', async () => {
    const { gateway } = createGateway([{ deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' }]);
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 5000 });
    const promise = hub.invoke({ capability: 'browser', action: 'snapshot' });
    hub.dispose();
    await expect(promise).rejects.toThrow('服务端正在关闭');
  });
});
