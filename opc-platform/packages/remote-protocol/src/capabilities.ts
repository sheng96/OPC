/** desktop is an explicit grant to a trusted private configuration-management device. */
export type RemoteCapabilityTier = 'standard' | 'desktop';

/**
 * Methods exposed to every paired Android device.
 *
 * Security invariant: desktop-local / secret-exposing methods such as
 * `models:getKey`, `app:openLocalPath`, `app:revealLocalPath`, `window:*`,
 * `runtime:chooseBinary`, `shellExecution:set`, and direct browser
 * CDP takeover are NEVER listed here.
 */
export const REMOTE_STANDARD_METHODS = [
  'app.getInfo',
  'company.get',
  'avatar.get',
  'chat.getSnapshot',
  'chat.loadOlderMessages',
  'chat.searchMessages',
  'chat.sendMessage',
  'chat.setReaction',
  'chat.getMessages',
  'chat.markRead',
  'chat.ensureAssistant',
  'chat.interrupt',
  'chat.getContextStats',
  'chat.compactContext',
  'chat.resetContext',
  'threads.start',
  'threads.list',
  'threads.markRead',
  'threads.decide',
  'threads.answer',
  'threads.close',
  'work.listTasks',
  'work.subtasks',
  'work.trace',
  'work.abortThread',
  'router.listSchedules',
  'router.listScheduleOccurrences',
  'router.createSchedule',
  'router.updateSchedule',
  'router.cancelSchedule',
  'chatMedia.register',
  'chatMedia.read',
  'docPreview.openSession',
  'docPreview.closeSession',
  'docPreview.readSpreadsheetPage',
  'docPreview.readAsset',
  'artifacts.read',
  'artifacts.listLibrary',
  'artifacts.delete',
  'artifacts.deleteBatch',
  'attachments.upload',
  'auth.refreshHttpToken',
  'speech.transcribe',
  'speech.startStream',
  'speech.pushAudio',
  'speech.stopStream',
  'speech.cancelStream',
  'speech.synthesize',
] as const;

export type RemoteStandardMethod = (typeof REMOTE_STANDARD_METHODS)[number];
export const REMOTE_DESKTOP_METHODS = [...REMOTE_STANDARD_METHODS, 'server.invoke', 'localCapability.respond', 'localCapability.changed'] as const;
export type RemoteMethod = (typeof REMOTE_DESKTOP_METHODS)[number];

const STANDARD_SET: ReadonlySet<string> = new Set(REMOTE_STANDARD_METHODS);
const DESKTOP_SET: ReadonlySet<string> = new Set(REMOTE_DESKTOP_METHODS);

export function isRemoteMethod(method: string): method is RemoteMethod {
  return DESKTOP_SET.has(method);
}

export function isMethodAllowedForTier(
  method: string,
  tier?: RemoteCapabilityTier,
): method is RemoteMethod {
  return (tier === 'desktop' ? DESKTOP_SET : STANDARD_SET).has(method);
}

export function isCapabilityTier(value: unknown): value is RemoteCapabilityTier {
  return value === 'standard' || value === 'desktop';
}

/** Unknown/legacy grants remain standard; never implicitly elevate a phone. */
export function normalizeCapabilityTier(value?: unknown): RemoteCapabilityTier {
  return value === 'desktop' ? 'desktop' : 'standard';
}
