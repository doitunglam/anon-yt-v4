import type { ElementHandle, Locator } from '@playwright/test';
import { expect } from '@playwright/test';
import {
  measureRowRhythm,
  type RowRhythmInput,
  type RowRhythmOptions,
} from '../../../src/test/row-rhythm.js';

/**
 * Row-rhythm quality oracle (`docs/ui-checklist.md` H7, `RULE-row-rhythm`, D14).
 *
 * One repeated list — output rows across a plan, attribute/check rows, step headers, channel-card
 * title and meta lines — must read as one column of equal lines: the same row height at rest (±1px),
 * the same gap between siblings (±1px), and one line per row with every text, icon and control
 * centred on the row's first line box, so a control or a long name can never wrap a row into a second
 * line. Every text line in a row stays on the shared line-height token, and a step header is a
 * `32px` line box including its review control.
 *
 * Height is measured on the row's own layout box, never on a control's hit area: a 44px touch target
 * drawn as a pseudo-element keeps the row's line box (`docs/ui-guide.md` §7, `RULE-responsive`).
 *
 * The measurement lives once in `apps/web/src/test/row-rhythm.ts`, a self-contained function that
 * takes one object argument, so Playwright serialises it into the page unchanged and the Storybook
 * stories call the identical code inside their own browser.
 *
 * `rows` may be one locator or several (a card's own title row, say), and `partners` index-pairs each
 * row with an element that must sit on its line (a status pill beside the name).
 */
export async function expectRowRhythm(
  rows: Locator | Locator[],
  options: RowRhythmOptions = {},
  partners?: Locator | Locator[],
): Promise<void> {
  const label = options.label ?? 'row list';
  const rowLocators = Array.isArray(rows) ? rows : [rows];
  const partnerLocators =
    partners === undefined ? [] : Array.isArray(partners) ? partners : [partners];

  const handles = (locators: Locator[]): Promise<ElementHandle[]> =>
    Promise.all(locators.map((locator) => locator.elementHandles())).then((groups) =>
      groups.flat(),
    );

  const rowHandles = await handles(rowLocators);
  const partnerHandles = await handles(partnerLocators);
  const page = rowLocators[0]?.page();
  if (!page) throw new Error(`[oracle:expectRowRhythm] ${label}: no page to measure`);

  // Playwright hands page functions DOM elements wrapped in its own handle types, and its generic
  // overloads recurse on those types; the measurement itself only needs `Element` members.
  const pageEvaluate = page.evaluate.bind(page) as unknown as (
    pageFunction: (input: RowRhythmInput) => string[],
    arg: RowRhythmInput,
  ) => Promise<string[]>;
  const issues = await pageEvaluate(measureRowRhythm, {
    rows: rowHandles as unknown as Element[],
    partners: partnerHandles as unknown as Element[],
    options,
  });

  expect(
    issues,
    `[oracle:expectRowRhythm] ${label}: row rhythm violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * The same check for several lists (one per production step): each list is measured on its own, so
 * every failure still names the list it came from.
 */
export async function expectRowRhythmIn(
  lists: Array<{ name: string; rows: Locator | Locator[] }>,
  options: RowRhythmOptions = {},
): Promise<void> {
  const failures: string[] = [];
  for (const list of lists) {
    try {
      await expectRowRhythm(list.rows, { ...options, label: list.name });
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  expect(failures, `[oracle:expectRowRhythm] ${failures.join('\n')}`).toEqual([]);
}
