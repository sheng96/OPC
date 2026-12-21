import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import type { RemoteServerDevicesView } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { DevicesPanel, type DevicesPanelProps } from './DevicesSection';

const view: RemoteServerDevicesView = {
  devices: [
    {
      id: 'pc-1',
      name: '我的电脑',
      platform: 'desktop',
      tier: 'desktop',
      online: true,
      lastIp: '100.88.12.34',
    },
    {
      id: 'phone-1',
      name: '我的手机',
      platform: 'android',
      tier: 'standard',
      online: false,
      lastIp: null,
    },
  ],
  pendingRequests: [
    {
      requestId: 'req-1',
      deviceName: '新手机',
      platform: 'android',
      remoteIp: '100.88.12.35',
      expiresAt: 1_700_000_060_000,
    },
  ],
};

function render(props: Partial<DevicesPanelProps>, locale: 'zh-CN' | 'en-US'): string {
  const merged: DevicesPanelProps = {
    view,
    code: { manualCode: '482913', expiresAt: 1_700_000_030_000 },
    now: 1_700_000_000_000,
    busy: null,
    error: null,
    notice: null,
    revokeConfirmId: null,
    onGenerate: vi.fn(),
    onApprove: vi.fn(),
    onReject: vi.fn(),
    onRevoke: vi.fn(),
    onSetTier: vi.fn(),
    ...props,
  };
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n.cloneInstance({ lng: locale })}>
      <DevicesPanel {...merged} />
    </I18nextProvider>,
  );
}

describe('DevicesPanel', () => {
  it.each([
    ['zh-CN', '设备授权', '一次性配对码', '剩余 30 秒', '新手机', '剩余 60 秒', '同意（电脑权限）', '我的手机', '设为电脑权限', '在线'],
    ['en-US', 'Device authorization', 'One-time pairing code', 'Expires in 30s', '新手机', 'Expires in 60s', 'Approve as computer', '我的手机', 'Allow as computer', 'Online'],
  ] as const)(
    'renders pairing code, pending request and paired devices in %s without missing i18n keys',
    (locale, title, codeLabel, countdown, pendingName, pendingCountdown, approveLabel, phoneName, tierAction, onlineLabel) => {
      const html = render({}, locale);
      for (const text of [title, codeLabel, countdown, pendingName, pendingCountdown, approveLabel, phoneName, tierAction, onlineLabel, '482913']) {
        expect(html).toContain(text);
      }
      expect(html).not.toMatch(/settings\.devices\./);
    },
  );

  it('reports an expired pairing code without offering the stale digits', () => {
    const html = render({ now: 1_700_000_040_000 }, 'zh-CN');
    expect(html).toContain('配对码已过期');
    expect(html).not.toContain('482913');
  });

  it('marks the revoke action for the device awaiting confirmation', () => {
    const html = render({ revokeConfirmId: 'phone-1' }, 'zh-CN');
    expect(html).toContain('再点一次确认撤销');
    expect(html).toContain('撤销授权');
  });

  it('surfaces action failures and confirmations', () => {
    const html = render({ error: '操作失败：请求已过期', notice: '已同意该设备，配对完成后会自动上线。' }, 'zh-CN');
    expect(html).toContain('操作失败：请求已过期');
    expect(html).toContain('已同意该设备');
  });

  it('highlights the permission that matches the requesting client platform', () => {
    const primaryLabels = (html: string) =>
      [...html.matchAll(/<button[^>]*bg-accent[^>]*>([^<]*)</g)].map((match) => match[1]);
    const phonePending = render({}, 'zh-CN');
    expect(phonePending).toContain('安卓手机');
    expect(primaryLabels(phonePending)).toContain('同意（手机权限）');
    expect(primaryLabels(phonePending)).not.toContain('同意（电脑权限）');

    const desktopPending = render(
      {
        view: {
          ...view,
          pendingRequests: [{ ...view.pendingRequests[0]!, platform: 'desktop', deviceName: '新电脑' }],
        },
      },
      'zh-CN',
    );
    expect(desktopPending).toContain('电脑客户端');
    expect(primaryLabels(desktopPending)).toContain('同意（电脑权限）');
    expect(primaryLabels(desktopPending)).not.toContain('同意（手机权限）');
  });
});
