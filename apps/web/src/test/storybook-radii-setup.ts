import { afterEach, expect } from 'vitest';
import { page } from 'vitest/browser';
import { measureRadii } from './radii-audit';

const CHECK_VIEWPORTS: ReadonlyArray<readonly [number, number]> = [
  [320, 640],
  [768, 1024],
  [1440, 900],
];

const settleLayout = (): Promise<void> =>
  new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.setTimeout(resolve, 20);
    });
  });

afterEach(async (context) => {
  // Only check stories whose own play/render succeeded; failing stories already report their cause.
  if (context.task.result?.state === 'fail') {
    return;
  }

  const initialWidth = window.innerWidth;
  const initialHeight = window.innerHeight;
  const allIssues: string[] = [];
  try {
    for (const [width, height] of CHECK_VIEWPORTS) {
      await page.viewport(width, height);
      await settleLayout();
      const issues = measureRadii({
        options: { label: `${context.task.name} @ ${width}x${height}` },
      });
      allIssues.push(...issues);
    }
  } finally {
    await page.viewport(initialWidth, initialHeight);
  }

  expect(
    allIssues,
    `[oracle:expectNoTouchingRadii] ${context.task.name} failed RULE-no-touching-radii:\n${allIssues.join('\n')}`,
  ).toEqual([]);
});
