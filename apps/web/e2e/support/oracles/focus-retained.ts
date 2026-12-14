import { expect, type Locator, type Page } from '@playwright/test';

/** Records any focus transition that leaves focus on the document body. */
export async function watchFocusNotLost(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window as typeof window & { __editorFocusLost?: boolean };
    state.__editorFocusLost = false;
    document.addEventListener('focusout', () => {
      queueMicrotask(() => {
        if (document.activeElement === document.body) state.__editorFocusLost = true;
      });
    });
  });
}

/** The named editor control retains focus instead of yielding it to the document body. */
export async function expectFocusNotLost(
  page: Page,
  target: Locator,
  label: string,
): Promise<void> {
  await expect(
    target,
    `[oracle:expectFocusNotLost] ${label}: expected target to retain focus`,
  ).toBeFocused();
  expect(
    await page.evaluate(
      () =>
        document.activeElement === document.body ||
        Boolean((window as typeof window & { __editorFocusLost?: boolean }).__editorFocusLost),
    ),
    `[oracle:expectFocusNotLost] ${label}: focus fell to body`,
  ).toBe(false);
}
