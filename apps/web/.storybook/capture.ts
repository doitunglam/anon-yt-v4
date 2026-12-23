import { expect, waitFor } from 'storybook/test';

/**
 * Holds a self-closing toast on screen until the visual layer captures it (round 7 F4).
 *
 * Built Storybook marks `#storybook-root[data-story-ready="true"]` only after `play` and every
 * finite animation have finished (`waitForAnimations`, `.storybook/preview.tsx`), and BackstopJS
 * waits for that mark before it shoots. A success toast drains its auto-close line over its own
 * `autoClose` window (5000 ms), so the ready signal resolved a fraction *after* the toast had
 * closed itself and the capture photographed an empty page.
 *
 * Pausing the line's animation makes the ready signal resolve at once while the toast is still up.
 * The visual layer's `onReady` script removes animations for every scenario anyway, so the captured
 * pixels are the same static line a person sees, and the product's auto-close timing is untouched.
 *
 * A story that stops calling this goes back to a 5 s wait and a blank capture: seeded fault 33.
 * `expectHeldForCapture` is the non-visual guard for that, and every story that holds a toast calls
 * it in the same step.
 */
export async function holdToastForCapture(lineOf: () => HTMLElement | null): Promise<HTMLElement> {
  await waitFor(() => expect(lineOf()).not.toBeNull());
  const line = lineOf()!;
  for (const animation of line.getAnimations()) animation.pause();
  return line;
}

/**
 * The capture-hold contract, asserted without pixels: the toast is still on screen, its auto-close
 * line is mounted, and every animation on that line is paused — so Storybook's ready signal cannot
 * wait out the auto-close window. Seeded fault 33 drops the hold and leaves the line running.
 */
export function expectHeldForCapture(lineOf: () => HTMLElement | null): HTMLElement {
  const line = lineOf();
  expect(line, '[toast:capture] the auto-close line is mounted for the capture').not.toBeNull();
  const animations = line!.getAnimations();
  expect(
    animations.length,
    '[toast:capture] the auto-close line animates over the toast window',
  ).toBeGreaterThan(0);
  expect(
    animations.map((animation) => animation.playState),
    '[toast:capture] every auto-close animation is paused, so the ready signal is not behind autoClose',
  ).toEqual(animations.map(() => 'paused'));
  return line!;
}
