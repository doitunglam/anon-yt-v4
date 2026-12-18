import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import {
  measureRadii,
  type RadiiAuditInput,
  type RadiiAuditOptions,
} from '../../../src/test/radii-audit.js';

/**
 * Quality oracle for `RULE-no-touching-radii` (`docs/ui-checklist.md` H8):
 *
 * - adjacent rounded surfaces keep at least `xs` (`10px`) spacing or belong to an approved group;
 * - nested rounded surfaces inside a parent corner zone keep concentric or flush-matching radii;
 * - edge-flush overlays (`Modal`, `Drawer`) keep `0px` corners on flush sides;
 * - no value is double-framed inside a bordered rounded container around a rounded chip.
 */
export async function expectNoTouchingRadii(
  page: Page,
  label: string,
  options: RadiiAuditOptions & { scope?: Locator } = {},
): Promise<void> {
  const { scope, ...auditOptions } = options;
  const rootHandle = scope ? await scope.elementHandle() : null;
  const pageEvaluate = page.evaluate.bind(page) as unknown as (
    pageFunction: (input: RadiiAuditInput) => string[],
    arg: RadiiAuditInput,
  ) => Promise<string[]>;
  const issues = await pageEvaluate(measureRadii, {
    root: rootHandle as unknown as Element | null,
    options: { ...auditOptions, label },
  });
  expect(
    issues,
    `[oracle:expectNoTouchingRadii] ${label}: radius violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
