import { describe, expect, it } from 'vitest';
import { findRouterModelRequest, isRouterModelRequest } from '../services/server/smokeRequests.mjs';

const marker = 'CACHE_PREFIX_CHANGED';
const routerTools = [{ type: 'function', function: { name: 'reply_to_user' } }];
const routerRequest = (content = marker) => ({
  tools: routerTools,
  messages: [{ role: 'system', content: '<router-role>会话</router-role>' }, { role: 'user', content }],
});

describe('server smoke request selection', () => {
  it('后台记忆整理包含相同测试文字时仍选中前台会话', () => {
    const reflection = { messages: [
      { role: 'system', content: '整理个人长期记忆，只输出 JSON' },
      { role: 'user', content: `新增对话记录 ${marker}` },
    ] };
    const router = routerRequest();
    expect(isRouterModelRequest(reflection)).toBe(false);
    expect(findRouterModelRequest([reflection, router], 0, marker)).toBe(router);
  });

  it('只有后台请求到达时继续等待，避免提前触发缓存断言', () => {
    const background = { messages: [{ role: 'user', content: marker }] };
    expect(findRouterModelRequest([background], 0, marker)).toBeUndefined();
  });

  it('忽略本轮之前的请求、历史消息以及工具回复', () => {
    const old = routerRequest();
    const history = routerRequest('其他消息');
    history.messages.splice(1, 0, { role: 'user', content: marker });
    const toolReply = routerRequest();
    toolReply.messages.at(-1).role = 'tool';
    const current = routerRequest([{ type: 'text', text: marker }]);
    expect(findRouterModelRequest([old, history, toolReply], 1, marker)).toBeUndefined();
    expect(findRouterModelRequest([old, history, toolReply, current], 1, marker)).toBe(current);
  });

  it('缺少或无效的工具目录不会被识别为前台会话', () => {
    for (const body of [null, {}, { tools: {} }, { tools: [null] }, { tools: [{ function: { name: 'reply_to_user' } }] }]) {
      expect(isRouterModelRequest(body)).toBe(false);
    }
  });
});
