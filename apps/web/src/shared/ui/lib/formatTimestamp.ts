/**
 * Human-readable timestamps for the job detail page (ui-checklist D6).
 *
 * The API speaks ISO-8601 UTC (`2026-11-29T10:00:02Z`), which is exact but unreadable in a log. Each
 * event's time goes through `Intl.DateTimeFormat` in the reader's locale and zone, and the run's own
 * heading uses the full date-time form, so no raw ISO string reaches the page.
 */

/** `medium` date and `short` time, in the reader's locale and zone (`29 Nov 2026, 10:00`). */
const DATE_TIME = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** The time of day alone, for an event row (`10:00:02`). */
const TIME_ONLY = new Intl.DateTimeFormat(undefined, {
  timeStyle: 'medium',
});

function parse(value: string): Date | null {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** A full timestamp for display, falling back to the raw value when it does not parse. */
export function formatTimestamp(value: string): string {
  const parsed = parse(value);
  return parsed ? DATE_TIME.format(parsed) : value;
}

/** A time-of-day for display, falling back to the raw value when it does not parse. */
export function formatTime(value: string): string {
  const parsed = parse(value);
  return parsed ? TIME_ONLY.format(parsed) : value;
}
