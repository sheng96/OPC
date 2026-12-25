import { describe, expect, it } from 'vitest';
import { latestMissedScheduleAt, nextScheduleAt } from './scheduleRule';

describe('Router schedule calendar rules', () => {
  it('calculates the next weekday in the selected timezone', () => {
    const after = Date.parse('2026-11-06T08:00:00Z'); // Friday, 16:00 in Shanghai
    expect(nextScheduleAt({ kind: 'cron', expression: '30 9 * * 1-5' }, after, 'Asia/Shanghai'))
      .toBe(Date.parse('2026-11-09T01:30:00Z'));
  });

  it('月末由 L 表示，31 日在短月直接跳过', () => {
    const after = Date.parse('2026-02-01T00:00:00Z');
    expect(nextScheduleAt({ kind: 'cron', expression: '0 12 31 * *' }, after, 'UTC'))
      .toBe(Date.parse('2026-03-31T12:00:00Z'));
    expect(nextScheduleAt({ kind: 'cron', expression: '0 12 L * *' }, after, 'UTC'))
      .toBe(Date.parse('2026-02-28T12:00:00Z'));
  });

  it('coalesces long-offline recurring schedules to the latest due occurrence', () => {
    const first = Date.parse('2026-01-01T09:00:00Z');
    const now = Date.parse('2026-01-05T15:00:00Z');
    expect(latestMissedScheduleAt({ kind: 'cron', expression: '0 9 * * *' }, first, now, 'UTC'))
      .toBe(Date.parse('2026-01-05T09:00:00Z'));
  });

  it('skips a nonexistent spring-forward wall time', () => {
    const after = Date.parse('2026-03-07T12:00:00Z');
    expect(nextScheduleAt({ kind: 'cron', expression: '30 2 * * *' }, after, 'America/New_York'))
      .toBe(Date.parse('2026-03-09T06:30:00Z'));
  });

  it('coalesces monthly schedules even after being offline for more than 40 days', () => {
    const first = Date.parse('2026-01-31T09:00:00Z');
    const now = Date.parse('2026-04-15T10:00:00Z'); // 74 days offline; latest due is Mar 31
    expect(latestMissedScheduleAt({ kind: 'cron', expression: '0 9 L * *' }, first, now, 'UTC'))
      .toBe(Date.parse('2026-03-31T09:00:00Z'));
  });

  it('returns consistent results across different timezones when formatter cache is active', () => {
    const after = Date.parse('2026-06-10T00:00:00Z');
    const shanghai = nextScheduleAt({ kind: 'cron', expression: '0 9 * * *' }, after, 'Asia/Shanghai');
    const tokyo = nextScheduleAt({ kind: 'cron', expression: '0 9 * * *' }, after, 'Asia/Tokyo');
    const utc = nextScheduleAt({ kind: 'cron', expression: '0 9 * * *' }, after, 'UTC');
    expect(shanghai).toBe(Date.parse('2026-06-10T01:00:00Z'));
    expect(tokyo).toBe(Date.parse('2026-06-10T00:00:00Z') + 24 * 60 * 60_000);
    expect(utc).toBe(Date.parse('2026-06-10T09:00:00Z'));
  });

  it('支持季度与年度多日期的 cron 规则', () => {
    const after = Date.parse('2026-12-28T01:00:01Z'); // 上海 12-28 09:00:01
    expect(nextScheduleAt({ kind: 'cron', expression: '0 9 1 1,4,7,10 *' }, after, 'Asia/Shanghai'))
      .toBe(Date.parse('2027-01-01T01:00:00Z'));
    expect(nextScheduleAt({ kind: 'cron', expression: '0 9 15 3,6 *' }, after, 'Asia/Shanghai'))
      .toBe(Date.parse('2027-03-15T01:00:00Z'));
  });

  it('cron 合并错过的多次触发时取最近一次，并拒绝非法表达式', () => {
    const first = Date.parse('2026-12-01T00:00:00Z');
    const now = Date.parse('2027-05-02T00:00:00Z');
    expect(
      latestMissedScheduleAt({ kind: 'cron', expression: '0 9 1 1,4,7,10 *' }, first, now, 'Asia/Shanghai'),
    ).toBe(Date.parse('2027-04-01T01:00:00Z'));
    expect(() => nextScheduleAt({ kind: 'cron', expression: '0 9 * *' }, now, 'Asia/Shanghai'))
      .toThrow(/5 个字段/);
  });
});
