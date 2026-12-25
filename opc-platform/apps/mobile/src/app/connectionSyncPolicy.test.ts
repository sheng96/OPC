import { describe, expect, it } from 'vitest';
import { isSameCompanyProfile, needsHostDataRefresh } from './connectionSyncPolicy';

describe('connectionSyncPolicy', () => {
  it('非无缝重连（首次连接 / 重连）时必须补拉档案与任务列表', () => {
    expect(
      needsHostDataRefresh({ isSeamless: false, profileHostId: 'h1', currentHostId: 'h1' }),
    ).toBe(true);
  });

  it('无缝切换且档案已属于当前主机时不再重复拉取', () => {
    expect(
      needsHostDataRefresh({ isSeamless: true, profileHostId: 'h1', currentHostId: 'h1' }),
    ).toBe(false);
  });

  it('无缝切换但档案属于另一台主机或缺失时要重新拉取', () => {
    expect(
      needsHostDataRefresh({ isSeamless: true, profileHostId: 'h0', currentHostId: 'h1' }),
    ).toBe(true);
    expect(
      needsHostDataRefresh({ isSeamless: true, profileHostId: null, currentHostId: 'h1' }),
    ).toBe(true);
  });

  it('公司档案内容相同时判定为同一份，避免触发状态更新循环', () => {
    const prev = { hostId: 'h1', profile: { assistantName: 'Buddy', logo: null } };
    expect(isSameCompanyProfile(prev, { hostId: 'h1', profile: { assistantName: 'Buddy', logo: null } })).toBe(true);
    expect(isSameCompanyProfile(prev, { hostId: 'h2', profile: prev.profile })).toBe(false);
    expect(isSameCompanyProfile(prev, { hostId: 'h1', profile: { assistantName: 'Lily' } })).toBe(false);
    expect(isSameCompanyProfile(null, { hostId: 'h1', profile: prev.profile })).toBe(false);
  });
});
