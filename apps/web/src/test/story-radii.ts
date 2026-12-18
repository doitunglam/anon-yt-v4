import { expect } from 'storybook/test';
import { measureRadii, type RadiiAuditOptions } from './radii-audit';

/**
 * UI-layer wrapper around the shared radii measurement (`RULE-no-touching-radii`, `H8`).
 *
 * Shares the exact DOM measurement function (`src/test/radii-audit.ts`) with the Playwright
 * oracle `expectNoTouchingRadii` (`apps/web/e2e/support/oracles/radii.ts`).
 */
export function expectStoryNoTouchingRadii(
  root?: Element | null,
  options: RadiiAuditOptions = {},
): void {
  const label = options.label ?? 'story';
  const issues = measureRadii({ root, options: { ...options, label } });
  expect(
    issues,
    `[oracle:expectNoTouchingRadii] ${label}: radius violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
