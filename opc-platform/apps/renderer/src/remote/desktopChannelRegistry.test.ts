import { describe, expect, it } from 'vitest';
import { IPC } from '@opc/shared/ipc';
import { DESKTOP_BUSINESS_CHANNELS } from '@opc/shared/desktopTransport';
import type { RemoteOpcBridge } from '../../../mobile/src/transport/remoteOpcBridge';
import { DesktopRpcTransport } from './desktopRpcTransport';

const whitelist = new Set<string>(DESKTOP_BUSINESS_CHANNELS);
const transport = new DesktopRpcTransport({} as unknown as RemoteOpcBridge);

// IPC 同时含调用通道与推送事件；事件键统一以 Event 结尾，不参与调用路由。
const channels = Object.entries(IPC).flatMap(([group, table]) =>
  Object.entries(table as Record<string, string>).map(([key, channel]) => ({
    name: `${group}.${key}`,
    channel,
    isEvent: key.endsWith('Event'),
  })),
);

describe('desktop channel registry', () => {
  it('classifies every invoke channel without leaking into server.invoke unnoticed', () => {
    const problems: string[] = [];
    for (const entry of channels) {
      if (entry.isEvent) {
        if (whitelist.has(entry.channel)) problems.push(`${entry.name} 是推送事件，不应进入 server.invoke 白名单`);
        continue;
      }
      const route = transport.routeOf(entry.channel);
      if (route === 'business' && !whitelist.has(entry.channel)) {
        problems.push(`${entry.name}(${entry.channel}) 直送 server.invoke，但服务端白名单缺少该通道`);
      }
      if ((route === 'local' || route === 'unsupported') && whitelist.has(entry.channel)) {
        problems.push(`${entry.name}(${entry.channel}) 归属 ${route}，不应出现在 server.invoke 白名单`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('keeps every whitelisted channel reachable from a client bridge', () => {
    const reachable = new Set(channels.filter((entry) => !entry.isEvent).map((entry) => entry.channel));
    expect([...whitelist].filter((channel) => !reachable.has(channel))).toEqual([]);
  });
});
