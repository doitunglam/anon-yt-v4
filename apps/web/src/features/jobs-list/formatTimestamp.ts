/**
 * Human-readable timestamps for the jobs pages (ui-checklist D6).
 *
 * The API speaks ISO-8601 UTC (`2026-11-29T09:05:00Z`), which is exact but unreadable in a table.
 * Everything the owner reads goes through `Intl.DateTimeFormat`, so it follows the machine's locale
 * and zone instead of being a raw string, and the formats are fixed (`medium` date + `short` time)
 * so two rows never disagree about their shape.
 */

/** `medium` date and `short` time, in the reader's locale and zone (`29 Nov 2026, 09:05`). */
const DATE_TIME = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** A timestamp for display, falling back to the raw value when the server sends something odd. */
export function formatTimestamp(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : DATE_TIME.format(parsed);
}
