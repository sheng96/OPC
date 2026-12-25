/**
 * 标准 5 段 cron（分 时 日 月 周），按计划时区的墙上时间求值。
 *
 * 与 POSIX cron 一致：日与星期同时限定时取「任一满足」，只限定其中一个时取该字段；
 * 当月没有该日（如 2 月 31 日）时直接跳过，不做月末顺延。
 *
 * 唯一扩展：日字段可用 `L` 表示当月最后一天（如 `0 9 L * *`）。
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** 覆盖 2 月 29 日跨世纪的最长间隔（2096 → 2104）。 */
const MAX_LOOKAHEAD_DAYS = 8 * 366 + 2;

interface FieldSpec {
  label: string;
  min: number;
  max: number;
  names?: Readonly<Record<string, number>>;
}

const MONTH_NAMES: Readonly<Record<string, number>> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

const WEEKDAY_NAMES: Readonly<Record<string, number>> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};

const FIELDS: readonly FieldSpec[] = [
  { label: '分钟', min: 0, max: 59 },
  { label: '小时', min: 0, max: 23 },
  { label: '日', min: 1, max: 31 },
  { label: '月', min: 1, max: 12, names: MONTH_NAMES },
  { label: '星期', min: 0, max: 7, names: WEEKDAY_NAMES },
];

export interface ParsedCron {
  /** 升序的合法分钟与小时，供求值时跳过不可能命中的日期。 */
  minutes: number[];
  hours: number[];
  daysOfMonth: Set<number>;
  months: Set<number>;
  /** 0-6，7 已归一为 0（周日）。 */
  daysOfWeek: Set<number>;
  /** 日字段含 `L`：当月最后一天也命中。 */
  lastDayOfMonth: boolean;
  /** 字段以 `*` 开头（Vixie 的 DOM_STAR / DOW_STAR），决定日与星期的组合方式。 */
  domWildcard: boolean;
  dowWildcard: boolean;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (formatterCache.size >= 64) {
    const oldest = formatterCache.keys().next().value;
    if (oldest !== undefined) formatterCache.delete(oldest);
  }
  formatterCache.set(timezone, formatter);
  return formatter;
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function zonedParts(at: number, timezone: string): WallParts {
  const parts = getFormatter(timezone).formatToParts(at);
  const value = Object.fromEntries(parts.map(({ type, value: text }) => [type, text]));
  return {
    year: Number(value.year),
    month: Number(value.month),
    day: Number(value.day),
    hour: Number(value.hour),
    minute: Number(value.minute),
  };
}

/** 墙上时间转 epoch；夏令时跳过的时间返回 null，重复的时间取第一次。 */
function resolveWallTime(parts: WallParts, timezone: string): number | null {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const sample = target + delta * 60 * MINUTE_MS;
    const local = zonedParts(sample, timezone);
    offsets.add(Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - sample);
  }
  const candidates = [...offsets]
    .map((offset) => target - offset)
    .filter((candidate) => {
      const check = zonedParts(candidate, timezone);
      return (
        check.year === parts.year &&
        check.month === parts.month &&
        check.day === parts.day &&
        check.hour === parts.hour &&
        check.minute === parts.minute
      );
    })
    .sort((a, b) => a - b);
  return candidates[0] ?? null;
}

function parseValue(token: string, spec: FieldSpec, index: number): number {
  const text = token.trim();
  if (!text) throw new Error(`Cron 第 ${index + 1} 个字段（${spec.label}）为空`);
  const named = spec.names?.[text.toUpperCase()];
  const value = named ?? (/^\d+$/.test(text) ? Number(text) : Number.NaN);
  if (!Number.isInteger(value) || value < spec.min || value > spec.max) {
    throw new Error(`Cron ${spec.label}字段无效：${text}（允许 ${spec.min}-${spec.max}）`);
  }
  return value;
}

function parseField(raw: string, spec: FieldSpec, index: number): number[] {
  const values = new Set<number>();
  for (const part of raw.split(',')) {
    if (!part) throw new Error(`Cron ${spec.label}字段存在空项`);
    const [rangePart, stepPart, extra] = part.split('/');
    if (extra !== undefined || rangePart === undefined) {
      throw new Error(`Cron ${spec.label}字段无效：${part}`);
    }
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
        throw new Error(`Cron ${spec.label}字段步长无效：${stepPart}`);
      }
      step = Number(stepPart);
    }

    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = spec.min;
      end = spec.max;
    } else if (rangePart.includes('-')) {
      const [from, to, more] = rangePart.split('-');
      if (more !== undefined || !from || !to) {
        throw new Error(`Cron ${spec.label}字段范围无效：${rangePart}`);
      }
      start = parseValue(from, spec, index);
      end = parseValue(to, spec, index);
      if (start > end) throw new Error(`Cron ${spec.label}字段范围起点大于终点：${rangePart}`);
    } else {
      start = parseValue(rangePart, spec, index);
      end = stepPart === undefined ? start : spec.max;
    }

    for (let value = start; value <= end; value += step) values.add(value);
  }
  if (values.size === 0) throw new Error(`Cron ${spec.label}字段没有可用取值`);
  return [...values].sort((a, b) => a - b);
}

export function parseCronExpression(expression: string): ParsedCron {
  if (typeof expression !== 'string') throw new Error('Cron 表达式必须是字符串');
  const fields = expression.trim().split(/\s+/).filter(Boolean);
  if (fields.length !== 5) {
    throw new Error(`Cron 表达式需要 5 个字段（分 时 日 月 周），当前 ${fields.length} 个`);
  }
  const [minuteRaw, hourRaw, dayRaw, monthRaw, weekdayRaw] = fields as [string, string, string, string, string];
  const minutes = parseField(minuteRaw, FIELDS[0]!, 0);
  const hours = parseField(hourRaw, FIELDS[1]!, 1);
  let lastDayOfMonth = false;
  const numericDayTokens: string[] = [];
  for (const token of dayRaw.split(',')) {
    const upper = token.toUpperCase();
    if (upper === 'L') {
      lastDayOfMonth = true;
      continue;
    }
    if (upper.includes('L')) throw new Error(`Cron 日字段无效：${token}`);
    numericDayTokens.push(token);
  }
  const daysOfMonth = numericDayTokens.length > 0
    ? new Set(parseField(numericDayTokens.join(','), FIELDS[2]!, 2))
    : new Set<number>();
  const months = new Set(parseField(monthRaw, FIELDS[3]!, 3));
  const daysOfWeek = new Set(
    parseField(weekdayRaw, FIELDS[4]!, 4).map((day) => (day === 7 ? 0 : day)),
  );
  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    lastDayOfMonth,
    domWildcard: dayRaw.startsWith('*'),
    dowWildcard: weekdayRaw.startsWith('*'),
  };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dayMatches(
  cron: ParsedCron,
  year: number,
  month: number,
  day: number,
  weekday: number,
): boolean {
  if (!cron.months.has(month)) return false;
  const domOk =
    cron.daysOfMonth.has(day) || (cron.lastDayOfMonth && day === daysInMonth(year, month));
  const dowOk = cron.daysOfWeek.has(weekday);
  // POSIX：日与星期都被限定时取「任一满足」，任一侧以 `*` 开头则两侧都要满足。
  if (cron.domWildcard || cron.dowWildcard) return domOk && dowOk;
  return domOk || dowOk;
}

export function nextCronAt(
  expression: string,
  after: number,
  timezone: string,
  maxDays = MAX_LOOKAHEAD_DAYS,
): number | null {
  const cron = parseCronExpression(expression);
  const current = zonedParts(after, timezone);
  const startDay = Date.UTC(current.year, current.month - 1, current.day);
  for (let offset = 0; offset <= maxDays; offset += 1) {
    const date = new Date(startDay + offset * DAY_MS);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!dayMatches(cron, year, month, day, date.getUTCDay())) continue;
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        if (
          offset === 0 &&
          (hour < current.hour || (hour === current.hour && minute <= current.minute))
        ) {
          continue;
        }
        const candidate = resolveWallTime({ year, month, day, hour, minute }, timezone);
        if (candidate !== null && candidate > after) return candidate;
      }
    }
  }
  return null;
}

/** 已经过期时取最近一次本该触发的时刻，用于合并错过的多次执行。 */
export function latestCronAt(
  expression: string,
  firstDueAt: number,
  now: number,
  timezone: string,
  maxDays = MAX_LOOKAHEAD_DAYS,
): number | null {
  if (firstDueAt > now) return null;
  const cron = parseCronExpression(expression);
  const current = zonedParts(now, timezone);
  const endDay = Date.UTC(current.year, current.month - 1, current.day);
  const hours = [...cron.hours].reverse();
  const minutes = [...cron.minutes].reverse();
  for (let offset = 0; offset <= maxDays; offset += 1) {
    const dayEpoch = endDay - offset * DAY_MS;
    if (dayEpoch + 2 * DAY_MS < firstDueAt) break;
    const date = new Date(dayEpoch);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!dayMatches(cron, year, month, day, date.getUTCDay())) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const candidate = resolveWallTime({ year, month, day, hour, minute }, timezone);
        if (candidate !== null && candidate <= now && candidate >= firstDueAt) return candidate;
      }
    }
  }
  return null;
}

/** 供表单预览展示接下来的若干次触发时刻。 */
export function cronNextRuns(
  expression: string,
  timezone: string,
  count: number,
  after = Date.now(),
): number[] {
  const runs: number[] = [];
  let cursor = after;
  for (let index = 0; index < count; index += 1) {
    const next = nextCronAt(expression, cursor, timezone);
    if (next === null) break;
    runs.push(next);
    cursor = next;
  }
  return runs;
}
