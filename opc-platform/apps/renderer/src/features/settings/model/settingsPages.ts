/**
 * Canonical list of settings page ids shared between SettingsShell routing,
 * deep-links, and the in-app user guide link validator.
 */
export const SETTINGS_PAGE_IDS = [
  'appearance',
  'notifications',
  'shortcuts',
  'company',
  'billing',
  'usage',
  'compaction',
  'triage',
  'memory',
  'workspaceRules',
  'consolidation',
  'runtime',
  'watchdog',
  'capabilitiesSkills',
  'capabilitiesExtensions',
  'localCapabilities',
  'desktop',
  'channelFeishu',
  'channelDingtalk',
  'channelSlack',
  'channelWecom',
  'channelTelegram',
  'channelQQ',
  'channelGitHub',
  'remote',
  'llm',
  'image',
  'video',
  'voice',
  'decision',
  'mcp',
  'network',
  'assistantTools',
  'guide',
  'about',
] as const;

export type SettingsPageId = (typeof SETTINGS_PAGE_IDS)[number];

export function isSettingsPageId(value: string | null): value is SettingsPageId {
  return value !== null && SETTINGS_PAGE_IDS.some((id) => id === value);
}
