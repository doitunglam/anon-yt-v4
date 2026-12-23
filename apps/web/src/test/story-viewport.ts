// Keep first: the jest-dom matcher types must be declared before `vitest/browser` adds its own
// narrower ones, or the unit tests' `toHaveTextContent(/…/)` stops type-checking.
import type {} from '@testing-library/jest-dom/vitest';
import { page } from 'vitest/browser';

/** Sizes the Storybook test runner's viewport; a no-op in Storybook itself (`.storybook`). */
export async function setStoryViewport(width: number, height: number): Promise<void> {
  await page.viewport(width, height);
}
