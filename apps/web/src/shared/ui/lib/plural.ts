/**
 * Count copy (`docs/ui-guide.md` §6 "Typographic accuracy": a plural helper, never `"1 items"`).
 *
 * It lives in `shared/ui` because every feature renders counts — a card's `1 output`, a header's
 * `English · 1 output`, an activity line's `1 item waiting` — and a feature never imports another
 * feature (`AGENTS.md` layer rules).
 */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
