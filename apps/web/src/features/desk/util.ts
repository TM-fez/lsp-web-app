import { calendarDay, todayISO } from '@/lib/utils/date';

/**
 * (Desk) "Tue 12 Dec" for a calendar date. The classic screens print `12-08`, which staff read
 * as a code, not a day. The date is a calendar day already (no clock), so it is formatted in UTC
 * on purpose — formatting it in any real zone could shift it by one.
 */
export function dayLabel(iso: string): string {
  const day = calendarDay(iso);
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
}

/** "today" / "tomorrow" / "yesterday" where that reads better than a date (Gaborone day). */
export function relativeDay(iso: string): string {
  const day = calendarDay(iso);
  if (day === todayISO()) return 'today';
  if (day === todayISO(1)) return 'tomorrow';
  if (day === todayISO(-1)) return 'yesterday';
  return dayLabel(day);
}

/** Whole days from `from` to `to`, both 'YYYY-MM-DD' (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${calendarDay(to)}T00:00:00Z`) - Date.parse(`${calendarDay(from)}T00:00:00Z`);
  return Number.isNaN(ms) ? 0 : Math.round(ms / 86_400_000);
}

/** "Good morning" by the clock in Gaborone, not the laptop's. */
export function greeting(now = new Date()): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Gaborone' }).format(now),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
