import { describe, expect, it, vi } from 'vitest';
import { decodeDesktopValue } from '@opc/shared/desktopTransport';
import { LocalCapabilityHub, type LocalCapabilityDevice } from './localCapabilityHub';
import { LocalCapabilityApprovalRequiredError } from '@opc/core/ports/localCapabilities';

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

  it('没有桌面客户端时回退到服务端浏览器', async () => {
    const { gateway } = createGateway([{ deviceId: 'phone', deviceName: 'Phone', tier: 'standard' }]);
    const fallbackInvoke = vi.fn().mockResolvedValue({ opened: true, title: 'Server' });
    const hub = new LocalCapabilityHub(gateway, { fallback: { invoke: fallbackInvoke } });
    await expect(
      hub.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } }),
    ).resolves.toEqual({ opened: true, title: 'Server' });
    expect(fallbackInvoke).toHaveBeenCalledWith({
      capability: 'browser',
      action: 'open',
      args: { url: 'https://example.com' },
    });
  });

  it('桌面客户端未开启本机能力时回退到服务端浏览器', async () => {
    const { gateway, events } = createGateway([{ deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' }]);
    const fallbackInvoke = vi.fn().mockResolvedValue({ text: 'server page' });
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 1000, fallback: { invoke: fallbackInvoke } });
    const promise = hub.invoke({ capability: 'browser', action: 'read' });
    const request = decodeDesktopValue((events[0]?.payload as { payload: unknown }).payload) as { requestId: string };
    hub.handleResponse(request.requestId, {
      ok: false,
      error: '本机能力「本机浏览器」未开启，请先在客户端设置中开启',
    });
    await expect(promise).resolves.toEqual({ text: 'server page' });
    expect(fallbackInvoke).toHaveBeenCalledTimes(1);
  });

  it('桌面客户端执行出错时不会静默回退', async () => {
    const { gateway, events } = createGateway([{ deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' }]);
    const fallbackInvoke = vi.fn();
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 1000, fallback: { invoke: fallbackInvoke } });
    const promise = hub.invoke({ capability: 'browser', action: 'click', args: { ref: 'e1' } });
    const request = decodeDesktopValue((events[0]?.payload as { payload: unknown }).payload) as { requestId: string };
    hub.handleResponse(request.requestId, { ok: false, error: '页面元素已失效，请重新获取快照' });
    await expect(promise).rejects.toThrow('页面元素已失效');
    expect(fallbackInvoke).not.toHaveBeenCalled();
  });

  it('客户端要求审批时抛出可识别的审批错误', async () => {
    const { gateway, events } = createGateway([{ deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' }]);
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 1000 });
    const promise = hub.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } });
    const request = decodeDesktopValue((events[0]?.payload as { payload: unknown }).payload) as { requestId: string };
    hub.handleResponse(request.requestId, {
      ok: false,
      code: 'approval_required',
      error: '操作需要用户审批',
      approval: { category: 'navigation', title: '打开网页 https://example.com', url: 'https://example.com' },
    });
    await expect(promise).rejects.toBeInstanceOf(LocalCapabilityApprovalRequiredError);
  });

  it('dispose 会拒绝所有挂起请求', async () => {
    const { gateway } = createGateway([{ deviceId: 'desktop-1', deviceName: 'PC', tier: 'desktop' }]);
    const hub = new LocalCapabilityHub(gateway, { timeoutMs: 5000 });
    const promise = hub.invoke({ capability: 'browser', action: 'snapshot' });
    hub.dispose();
    await expect(promise).rejects.toThrow('服务端正在关闭');
  });
});
