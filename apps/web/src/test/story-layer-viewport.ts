import { expect } from 'storybook/test';

/** Checks a visible Storybook layer against all viewport edges. */
export async function expectStoryLayerInViewport(layer: HTMLElement, label: string): Promise<void> {
  const rect = layer.getBoundingClientRect();
  await expect(
    rect.left,
    `[oracle:expectStoryLayerInViewport] ${label}: left`,
  ).toBeGreaterThanOrEqual(0);
  await expect(
    rect.right,
    `[oracle:expectStoryLayerInViewport] ${label}: right`,
  ).toBeLessThanOrEqual(window.innerWidth);
  await expect(
    rect.top,
    `[oracle:expectStoryLayerInViewport] ${label}: top`,
  ).toBeGreaterThanOrEqual(0);
  await expect(
    rect.bottom,
    `[oracle:expectStoryLayerInViewport] ${label}: bottom`,
  ).toBeLessThanOrEqual(window.innerHeight);
}
