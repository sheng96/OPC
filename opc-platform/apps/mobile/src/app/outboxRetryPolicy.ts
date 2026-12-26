export interface SendAttempt {
  at: number;
  serverEpoch?: string;
  attempts: number;
}

export function canRetryUnconfirmedSend(
  sent: SendAttempt,
  server: { idempotentSend?: boolean; chatRevisionEpoch?: string },
  now: number,
  sessionStartedAt: number,
): boolean {
  // 服务端去重仅存在于当前进程。旧版服务端只在本次客户端运行期间尝试恢复。
  return Boolean(server.idempotentSend) &&
    sent.serverEpoch === server.chatRevisionEpoch &&
    (sent.serverEpoch !== undefined || sent.at >= sessionStartedAt) &&
    now - sent.at <= 60_000 && sent.attempts < 4;
}
