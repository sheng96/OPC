/**
 * 连接同步策略（纯函数，便于单测）。
 *
 * 连接变为 connected 时要补拉公司档案与任务列表；但这份数据一旦拉过就只随
 * 连接 epoch 更新，不能再因为「档案状态变了」回头触发同步，否则会形成无限拉取循环。
 */
export function needsHostDataRefresh(input: {
  isSeamless: boolean;
  profileHostId: string | null | undefined;
  currentHostId: string | null;
}): boolean {
  return !input.isSeamless || input.profileHostId !== input.currentHostId;
}

export function reusableChatRevision(input: {
  cacheEpoch?: string;
  serverEpoch?: string;
  rev: number;
}): number {
  return input.serverEpoch && input.cacheEpoch === input.serverEpoch && Number.isSafeInteger(input.rev) && input.rev > 0
    ? input.rev
    : 0;
}

/** 公司档案内容没变时保持原引用，避免无意义的 React 状态更新。 */
export function isSameCompanyProfile(
  prev: { hostId: string; profile: unknown } | null,
  next: { hostId: string; profile: unknown },
): boolean {
  return (
    prev !== null &&
    prev.hostId === next.hostId &&
    JSON.stringify(prev.profile) === JSON.stringify(next.profile)
  );
}
