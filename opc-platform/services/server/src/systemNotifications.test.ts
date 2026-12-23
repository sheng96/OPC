import { describe, expect, it } from 'vitest';
import { buildRealtimeAlertNotification, buildWatchdogEscalationAlert } from './systemNotifications';

describe('system notifications', () => {
  it('builds a stable watchdog escalation error alert', () => {
    const alert = buildWatchdogEscalationAlert({
      incident: { id: 'inc-1', subjectId: 'task-1', summary: '任务连续失败' },
      taskTitle: '整理资料',
      threadId: 'thread-1',
      conversationId: 'conv-1',
      now: 123,
    });
    expect(alert).toEqual({
      id: 'watchdog:task-1',
      source: 'watchdog',
      category: 'error',
      title: '整理资料',
      body: '任务连续失败',
      conversationId: 'conv-1',
      threadId: 'thread-1',
      taskId: 'task-1',
      createdAt: 123,
    });
  });

  it('maps realtime urgency to needsAction or reply alerts', () => {
    const high = buildRealtimeAlertNotification({
      triggerId: 'flow-1:100',
      flowId: 'flow-1',
      title: '价格告警',
      body: '价格低于阈值',
      urgency: 'high',
      conversationId: 'conv-1',
      now: 456,
    });
    expect(high).toMatchObject({
      id: 'realtime:flow-1:100',
      source: 'realtime',
      category: 'needsAction',
      title: '价格告警',
      body: '价格低于阈值',
      conversationId: 'conv-1',
      flowId: 'flow-1',
      urgency: 'high',
      createdAt: 456,
    });
    const normal = buildRealtimeAlertNotification({
      triggerId: 'flow-2:200',
      flowId: 'flow-2',
      title: '页面更新',
      body: '检测到页面变化',
      urgency: 'normal',
    });
    expect(normal.category).toBe('reply');
    expect(normal.urgency).toBe('normal');
  });
});
