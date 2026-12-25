import type { RouterScheduleRule } from '@opc/shared/domain';
import { latestCronAt, nextCronAt, parseCronExpression } from '@opc/shared/cron';

export function validateScheduleRule(rule: RouterScheduleRule): void {
  if (!rule || typeof rule !== 'object') throw new Error('计划规则无效');
  if (rule.kind === 'once') {
    if (!Number.isSafeInteger(rule.at) || rule.at <= 0) throw new Error('单次计划时间无效');
    return;
  }
  if (rule.kind !== 'cron') throw new Error('暂不支持此重复规则');
  if (typeof rule.expression !== 'string') throw new Error('Cron 计划需要表达式');
  parseCronExpression(rule.expression);
}

export function validateTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new Error(`无效的时区：${timezone}`);
  }
}

export function nextScheduleAt(
  rule: RouterScheduleRule,
  after: number,
  timezone: string,
): number | null {
  validateScheduleRule(rule);
  validateTimezone(timezone);
  if (rule.kind === 'once') return rule.at > after ? rule.at : null;
  return nextCronAt(rule.expression, after, timezone);
}

/** Returns the latest due calendar occurrence, coalescing older missed runs. */
export function latestMissedScheduleAt(
  rule: RouterScheduleRule,
  firstDueAt: number,
  now: number,
  timezone: string,
): number | null {
  if (firstDueAt > now) return null;
  if (rule.kind === 'once') return rule.at >= firstDueAt && rule.at <= now ? rule.at : null;
  validateScheduleRule(rule);
  validateTimezone(timezone);
  return latestCronAt(rule.expression, firstDueAt, now, timezone);
}
