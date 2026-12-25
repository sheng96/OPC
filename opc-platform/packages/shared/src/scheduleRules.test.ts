import { describe, expect, it } from 'vitest';
import {
  normalizeScheduleRule,
  scheduleShortcutOf,
  shortcutToCronExpression,
} from './schedules';

describe('计划快捷方式与 cron 互转', () => {
  it('把五种快捷输入落成规范 cron 表达式', () => {
    expect(shortcutToCronExpression({ kind: 'daily', time: '09:00' })).toBe('0 9 * * *');
    expect(shortcutToCronExpression({ kind: 'weekdays', time: '18:30' })).toBe('30 18 * * 1-5');
    expect(shortcutToCronExpression({ kind: 'weekly', time: '09:00', daysOfWeek: [1, 3, 7] })).toBe(
      '0 9 * * 0,1,3',
    );
    expect(shortcutToCronExpression({ kind: 'monthly', time: '08:00', dayOfMonth: 15 })).toBe(
      '0 8 15 * *',
    );
    expect(() => shortcutToCronExpression({ kind: 'weekly', time: '09:00', daysOfWeek: [] })).toThrow(
      /至少一天/,
    );
    expect(() => shortcutToCronExpression({ kind: 'monthly', time: '09:00', dayOfMonth: 32 })).toThrow(
      /1 到 31/,
    );
  });

  it('把规范表达式识别回快捷方式，其余归为自定义', () => {
    expect(scheduleShortcutOf({ kind: 'cron', expression: '0 9 * * *' })).toEqual({
      kind: 'daily',
      time: '09:00',
    });
    expect(scheduleShortcutOf({ kind: 'cron', expression: '30 18 * * 1-5' })).toEqual({
      kind: 'weekdays',
      time: '18:30',
    });
    expect(scheduleShortcutOf({ kind: 'cron', expression: '0 9 * * 0,1,3' })).toEqual({
      kind: 'weekly',
      time: '09:00',
      daysOfWeek: [1, 3, 7],
    });
    expect(scheduleShortcutOf({ kind: 'cron', expression: '0 8 15 * *' })).toEqual({
      kind: 'monthly',
      time: '08:00',
      dayOfMonth: 15,
    });
    expect(scheduleShortcutOf({ kind: 'cron', expression: '0 9 1 1,4,7,10 *' })).toBeNull();
    expect(scheduleShortcutOf({ kind: 'cron', expression: '0 9 L * *' })).toBeNull();
    expect(scheduleShortcutOf({ kind: 'once', at: 1 })).toBeNull();
  });

  it.each(['0 9 1-31 * 1-5', '0 9 15 * 0-6', '0 9 */2 * *', '0 9 15 * */2'])(
    '保留无法等价回填的自定义规则 %s', (expression) => {
      expect(scheduleShortcutOf({ kind: 'cron', expression })).toBeNull();
    },
  );

  it('旧版规则就地升级为 cron，其余不认识的规则报错', () => {
    expect(normalizeScheduleRule({ kind: 'daily', time: '09:00' })).toEqual({
      kind: 'cron',
      expression: '0 9 * * *',
    });
    expect(normalizeScheduleRule({ kind: 'weekdays', time: '09:00' })).toEqual({
      kind: 'cron',
      expression: '0 9 * * 1-5',
    });
    expect(normalizeScheduleRule({ kind: 'weekly', time: '09:00', daysOfWeek: [5] })).toEqual({
      kind: 'cron',
      expression: '0 9 * * 5',
    });
    expect(normalizeScheduleRule({ kind: 'monthly', time: '09:00', dayOfMonth: 31 })).toEqual({
      kind: 'cron',
      expression: '0 9 31 * *',
    });
    expect(normalizeScheduleRule({ kind: 'once', at: 123 })).toEqual({ kind: 'once', at: 123 });
    expect(normalizeScheduleRule({ kind: 'cron', expression: '0 9 * * *' })).toEqual({
      kind: 'cron',
      expression: '0 9 * * *',
    });
    expect(() => normalizeScheduleRule({ kind: 'yearly' })).toThrow(/暂不支持/);
    expect(() => normalizeScheduleRule(null)).toThrow(/规则无效/);
  });
});
