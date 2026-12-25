import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCompanyDatabase, type CompanyDatabase } from './companyDatabase';
import { ThreadRepository } from './threadRepository';
import { RouterScheduleRepository } from './routerScheduleRepository';

let dir: string;
let db: CompanyDatabase;
let now: number;
let schedules: RouterScheduleRepository;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'opc-schedules-'));
  db = openCompanyDatabase(path.join(dir, 'company.db'));
  now = Date.parse('2026-01-01T08:00:00Z');
  schedules = new RouterScheduleRepository(db, () => now, (() => { let id = 0; return () => `id-${++id}`; })());
});

afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('RouterScheduleRepository', () => {
  it('writes one occurrence and one Router event transactionally, then advances schedule', () => {
    const schedule = schedules.create({ title: '每日简报', instruction: '查看今天的邮件', timezone: 'UTC',
      rule: { kind: 'cron', expression: '0 9 * * *' } });
    now = Date.parse('2026-01-04T10:00:00Z');
    const result = schedules.enqueueDue();
    expect(result.due).toHaveLength(1);
    expect(result.skipped).toBe(3);
    expect(schedules.get(schedule.id)?.nextRunAt).toBe(Date.parse('2026-01-05T09:00:00Z'));
    const event = new ThreadRepository(db).eventByDedupeKey(`schedule:${schedule.id}:${Date.parse('2026-01-04T09:00:00Z')}`);
    expect(event?.kind).toBe('schedule.due');
    expect(event?.payload.instruction).toBe('查看今天的邮件');
    expect(schedules.occurrences(schedule.id)).toHaveLength(1);
    expect(schedules.enqueueDue().due).toHaveLength(0);
  });

  it('advances a cron schedule across quarters', () => {
    const schedule = schedules.create({ title: '季度申报', instruction: '核对征期', timezone: 'Asia/Shanghai',
      rule: { kind: 'cron', expression: '0 9 1 1,4,7,10 *' } });
    expect(schedule.nextRunAt).toBe(Date.parse('2026-04-01T01:00:00Z'));
    now = Date.parse('2026-04-01T01:30:00Z');
    expect(schedules.enqueueDue().due).toHaveLength(1);
    expect(schedules.get(schedule.id)?.nextRunAt).toBe(Date.parse('2026-07-01T01:00:00Z'));
  });

  it('把旧版 daily/weekly 规则读成 cron，回写时落新格式', () => {
    const legacy = { kind: 'weekly', time: '09:30', daysOfWeek: [1, 3] };
    const row = { id: 'legacy-1', title: '旧计划', instruction: '旧数据', rule_json: JSON.stringify(legacy),
      timezone: 'UTC', status: 'active', next_run_at: Date.parse('2026-01-05T09:30:00Z'),
      last_run_at: null, created_at: 1, updated_at: 1 };
    db.prepare(`INSERT INTO router_schedule
      (id,title,instruction,rule_json,timezone,status,next_run_at,last_run_at,created_at,updated_at)
      VALUES (@id,@title,@instruction,@rule_json,@timezone,@status,@next_run_at,@last_run_at,@created_at,@updated_at)`).run(row);
    const loaded = schedules.get('legacy-1');
    expect(loaded?.rule).toEqual({ kind: 'cron', expression: '30 9 * * 1,3' });
    schedules.update('legacy-1', { title: '旧计划改名' });
    const persisted = db.prepare('SELECT rule_json FROM router_schedule WHERE id = ?').get('legacy-1') as { rule_json: string };
    expect(JSON.parse(persisted.rule_json)).toEqual({ kind: 'cron', expression: '30 9 * * 1,3' });
  });

  it('marks one-time schedules completed and does not duplicate after another tick', () => {
    const runAt = now + 60_000;
    const schedule = schedules.create({ title: '提醒', instruction: '检查发布状态', timezone: 'UTC', rule: { kind: 'once', at: runAt } });
    now = runAt + 1;
    expect(schedules.enqueueDue().due).toHaveLength(1);
    expect(schedules.get(schedule.id)?.status).toBe('completed');
    expect(schedules.enqueueDue().due).toHaveLength(0);
  });

  it('pauses and resumes, rejects invalid timezone, and does not reactivate cancelled plans', () => {
    const schedule = schedules.create({ title: '检查', instruction: '检查', rule: { kind: 'cron', expression: '0 9 * * *' } });
    expect(() => schedules.update(schedule.id, { timezone: 'not/a-zone' })).toThrow('无效的时区');
    expect(schedules.update(schedule.id, { status: 'paused' }).nextRunAt).toBeNull();
    expect(schedules.update(schedule.id, { status: 'active' }).nextRunAt).not.toBeNull();
    schedules.cancel(schedule.id);
    expect(() => schedules.update(schedule.id, { status: 'active' })).toThrow('已结束的计划');
  });

  it('peekNextRunAt tracks the earliest active schedule across create, pause, resume, and cancel', () => {
    expect(schedules.peekNextRunAt()).toBeNull();
    const later = schedules.create({
      title: '较晚',
      instruction: '晚一点',
      timezone: 'UTC',
      rule: { kind: 'once', at: now + 120_000 },
    });
    expect(schedules.peekNextRunAt()).toBe(now + 120_000);

    const earlier = schedules.create({
      title: '较早',
      instruction: '早一点',
      timezone: 'UTC',
      rule: { kind: 'once', at: now + 30_000 },
    });
    expect(schedules.peekNextRunAt()).toBe(now + 30_000);

    schedules.update(earlier.id, { status: 'paused' });
    expect(schedules.peekNextRunAt()).toBe(now + 120_000);

    schedules.cancel(later.id);
    expect(schedules.peekNextRunAt()).toBeNull();
  });

  it('isolates a corrupted schedule row so healthy due schedules still enqueue, and pauses the bad row', () => {
    const healthy = schedules.create({
      title: '健康计划',
      instruction: '正常执行',
      timezone: 'UTC',
      rule: { kind: 'once', at: now + 60_000 },
    });
    db.prepare(
      `INSERT INTO router_schedule
        (id,title,instruction,rule_json,timezone,status,next_run_at,last_run_at,created_at,updated_at)
       VALUES (?,?,?,?,?,'active',?,NULL,?,?)`,
    ).run('corrupted-1', '坏计划', '内容', '{not-json', 'UTC', now + 30_000, now, now);

    now += 65_000;
    const result = schedules.enqueueDue();
    expect(result.due).toHaveLength(1);
    expect(result.due[0]?.scheduleId).toBe(healthy.id);
    expect(result.failed).toBe(1);
    expect(schedules.get(healthy.id)?.status).toBe('completed');
    const badRow = db.prepare('SELECT status, next_run_at FROM router_schedule WHERE id = ?').get('corrupted-1') as {
      status: string;
      next_run_at: number | null;
    };
    expect(badRow.status).toBe('paused');
    expect(badRow.next_run_at).toBeNull();
    expect(schedules.peekNextRunAt()).toBeNull();
  });

  it('handles duplicate occurrence idempotently and still advances next_run_at', () => {
    const daily = schedules.create({
      title: '每日',
      instruction: '汇报',
      timezone: 'UTC',
      rule: { kind: 'cron', expression: '0 9 * * *' },
    });
    const firstDue = Date.parse('2026-01-01T09:00:00Z');
    now = firstDue + 1_000;
    expect(schedules.enqueueDue().due).toHaveLength(1);

    // Simulate a rolled-back next_run_at pointing back at the already-recorded occurrence.
    db.prepare('UPDATE router_schedule SET next_run_at = ? WHERE id = ?').run(firstDue, daily.id);
    const replay = schedules.enqueueDue();
    expect(replay.due).toHaveLength(0);
    expect(replay.failed).toBe(0);
    expect(schedules.get(daily.id)?.nextRunAt).toBe(Date.parse('2026-01-02T09:00:00Z'));
  });
});
