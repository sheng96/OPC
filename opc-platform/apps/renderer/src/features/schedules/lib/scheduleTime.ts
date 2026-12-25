import { buildTimezoneList } from '@opc/shared/schedules';
import { appTimeZone } from '@/shared/lib/appTime';
import type { SelectOption } from '@/shared/ui/Select';

export {
  COMMON_TIMEZONES,
  SCHEDULE_TEMPLATES,
  buildSevenDayScheduleCalendar,
  computePreviewNextRun,
  cronNextRuns,
  datePartsInZone,
  defaultOnceDateAndTime,
  describeScheduleRule,
  formatRelativeCountdown,
  formatScheduleDateTime,
  formatSyncClock,
  formatZoneClock,
  formatZoneMonthDay,
  formatZoneWeekday,
  occurrenceTriageMeta,
  offsetDateInput,
  parseCronExpression,
  scheduleShortcutOf,
  shortcutToCronExpression,
  sortSchedulesForDisplay,
  splitCountdownParts,
  summarizeScheduleMetrics,
  wallTimeToEpoch,
  type CountdownParts,
  type ScheduleOverviewMetrics,
  type ScheduleShortcut,
  type ScheduleShortcutKind,
  type ScheduleTemplatePreset,
  type SevenDayCalendarDay,
  type SevenDayScheduleCalendar,
  type ZonedDateParts,
} from '@opc/shared/schedules';

export function defaultScheduleTimeZone(): string {
  return appTimeZone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function buildTimezoneOptions(extraZones: readonly (string | undefined)[] = []): SelectOption[] {
  return buildTimezoneList(extraZones) as SelectOption[];
}
