import { expect } from 'storybook/test';
import { measureRowRhythm, type RowRhythmOptions } from './row-rhythm';

/**
 * UI-layer wrapper around the shared row-rhythm measurement (`RULE-row-rhythm`, D14, H7).
 *
 * The web-e2e oracle `expectRowRhythm` and this helper run the identical function from
 * `src/test/row-rhythm.ts`; only the assertion library differs (Playwright's `expect` there,
 * Storybook's here), so a story and the browser journey can never drift into two different
 * definitions of one rhythm.
 */
export function expectStoryRowRhythm(rows: Element[], options: RowRhythmOptions = {}): void {
  const label = options.label ?? 'row list';
  const issues = measureRowRhythm({ rows, options });
  expect(
    issues,
    `[oracle:expectRowRhythm] ${label}: row rhythm violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
