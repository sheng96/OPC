import { describe, expect, it } from 'vitest';
import { cronNextRuns, latestCronAt, nextCronAt, parseCronExpression } from './cron';

const iso = (value: string) => Date.parse(value);

describe('cron 表达式解析', () => {
  it('支持通配、列表、区间、步长与英文别名', () => {
    const parsed = parseCronExpression('*/15 9-17 1,15 JAN-MAR mon');
    expect(parsed.minutes).toEqual([0, 15, 30, 45]);
    expect(parsed.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect([...parsed.daysOfMonth].sort((a, b) => a - b)).toEqual([1, 15]);
    expect([...parsed.months].sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect([...parsed.daysOfWeek]).toEqual([1]);
    expect(parsed.domWildcard).toBe(false);
    expect(parsed.dowWildcard).toBe(false);
  });

  it('把 7 归一为周日并标记星号字段', () => {
    const parsed = parseCronExpression('0 9 * * 7');
    expect([...parsed.daysOfWeek]).toEqual([0]);
    expect(parsed.domWildcard).toBe(true);
    expect(parsed.dowWildcard).toBe(false);
  });

  it('拒绝字段数不对或取值非法的表达式', () => {
    expect(() => parseCronExpression('0 9 * *')).toThrow(/5 个字段/);
    expect(() => parseCronExpression('60 9 * * *')).toThrow(/分钟/);
    expect(() => parseCronExpression('0 24 * * *')).toThrow(/小时/);
    expect(() => parseCronExpression('0 9 32 * *')).toThrow(/日/);
    expect(() => parseCronExpression('0 9 * 13 *')).toThrow(/月/);
    expect(() => parseCronExpression('0 9 * * FOO')).toThrow(/星期/);
    expect(() => parseCronExpression('0 9 * * */0')).toThrow(/步长/);
    expect(() => parseCronExpression('0 9 * * 5-1')).toThrow(/起点大于终点/);
  });
});

describe('cron 下次执行时刻', () => {
  it('求季度首个工作日的 09:00', () => {
    const after = iso('2026-12-28T09:00:01+08:00');
    expect(nextCronAt('0 9 1 1,4,7,10 *', after, 'Asia/Shanghai')).toBe(
      iso('2027-01-01T09:00:00+08:00'),
    );
  });

  it('支持每几个月与每年多个月份的日期', () => {
    expect(
      nextCronAt('0 9 1 */3 *', iso('2026-12-26T10:00:00+08:00'), 'Asia/Shanghai'),
    ).toBe(iso('2027-01-01T09:00:00+08:00'));
    expect(
      nextCronAt('0 9 15 3,6 *', iso('2026-12-26T10:00:00+08:00'), 'Asia/Shanghai'),
    ).toBe(iso('2027-03-15T09:00:00+08:00'));
  });

  it('日与星期同时限定时任一满足即触发', () => {
    // 2027-01-01 是周五，2027-01-13 是周三，两次都应命中 `13 * 5`。
    const first = nextCronAt('0 9 13 * 5', iso('2026-12-26T10:00:00+08:00'), 'Asia/Shanghai');
    expect(first).toBe(iso('2027-01-01T09:00:00+08:00'));
    expect(nextCronAt('0 9 13 * 5', first!, 'Asia/Shanghai')).toBe(
      iso('2027-01-08T09:00:00+08:00'),
    );
  });

  it('当月没有该日时跳过而不是顺延', () => {
    expect(
      nextCronAt('0 9 31 * *', iso('2027-01-31T10:00:00+08:00'), 'Asia/Shanghai'),
    ).toBe(iso('2027-03-31T09:00:00+08:00'));
  });

  it('能跨到下一个闰年的 2 月 29 日', () => {
    expect(
      nextCronAt('0 9 29 2 *', iso('2026-03-01T00:00:00+08:00'), 'Asia/Shanghai'),
    ).toBe(iso('2028-02-29T09:00:00+08:00'));
  });

  it('跳过夏令时不存在的那一分钟', () => {
    const next = nextCronAt(
      '30 2 * * *',
      iso('2026-03-07T12:00:00-05:00'),
      'America/New_York',
    );
    expect(next).toBe(iso('2026-03-09T02:30:00-04:00'));
  });

  it('L 表示当月最后一天，可与其他日期并列', () => {
    const after = iso('2027-02-01T00:00:00+08:00');
    expect(nextCronAt('0 9 L * *', after, 'Asia/Shanghai')).toBe(
      iso('2027-02-28T09:00:00+08:00'),
    );
    expect(nextCronAt('0 9 1,L * *', after, 'Asia/Shanghai')).toBe(
      iso('2027-02-01T09:00:00+08:00'),
    );
    expect(
      nextCronAt('0 9 L * *', iso('2028-02-01T00:00:00+08:00'), 'Asia/Shanghai'),
    ).toBe(iso('2028-02-29T09:00:00+08:00'));
    expect(() => parseCronExpression('0 9 1-L * *')).toThrow(/日字段无效/);
  });

  it('取最近一次已到期时刻与预览列表', () => {
    const latest = latestCronAt(
      '0 9 1 1,4,7,10 *',
      iso('2026-12-01T00:00:00+08:00'),
      iso('2027-05-02T00:00:00+08:00'),
      'Asia/Shanghai',
    );
    expect(latest).toBe(iso('2027-04-01T09:00:00+08:00'));
    expect(
      cronNextRuns('0 9 1 1,4,7,10 *', 'Asia/Shanghai', 3, iso('2026-12-26T00:00:00+08:00')),
    ).toEqual([
      iso('2027-01-01T09:00:00+08:00'),
      iso('2027-04-01T09:00:00+08:00'),
      iso('2027-07-01T09:00:00+08:00'),
    ]);
  });
});
