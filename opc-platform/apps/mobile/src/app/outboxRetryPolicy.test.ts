import { expect, it } from 'vitest';
import { canRetryUnconfirmedSend } from './outboxRetryPolicy';

it('允许近期未确认消息用原 ID 恢复发送，并在重启、超时或达到上限时停止', () => {
  const sent = { at: 1_000, serverEpoch: 'before', attempts: 1 };
  const server = { idempotentSend: true, chatRevisionEpoch: 'before' };
  expect(canRetryUnconfirmedSend(sent, server, 2_000, 1_500)).toBe(true);
  expect(canRetryUnconfirmedSend(sent, { ...server, chatRevisionEpoch: 'after' }, 2_000, 1_500)).toBe(false);
  expect(canRetryUnconfirmedSend(sent, { ...server, idempotentSend: false }, 2_000, 1_500)).toBe(false);
  expect(canRetryUnconfirmedSend(sent, server, 61_001, 500)).toBe(false);
  expect(canRetryUnconfirmedSend({ ...sent, attempts: 4 }, server, 2_000, 500)).toBe(false);
});

it('旧服务器的未确认消息仅在本次客户端运行期间自动重试', () => {
  const sent = { at: 1_000, attempts: 1 };
  const server = { idempotentSend: true };
  expect(canRetryUnconfirmedSend(sent, server, 2_000, 500)).toBe(true);
  expect(canRetryUnconfirmedSend(sent, server, 2_000, 1_500)).toBe(false);
});
