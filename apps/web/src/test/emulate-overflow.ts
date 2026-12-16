import { vi } from 'vitest';

/**
 * Makes every element report overflowing content, as a clamped long text does in a browser.
 *
 * jsdom has no layout engine (every `clientWidth` is `0`), so `FadeClamp` can never measure an
 * overflow there. A unit test that proves a `Show all <label>` affordance calls this before it
 * renders and restores the spies in `afterEach` (`vi.restoreAllMocks()`); the browser proof stays
 * in the component's stories.
 */
export function emulateOverflow(): void {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    // `FadeClamp` decides overflow by comparing its two hidden mirrors: the natural one reports
    // the full text height, the clamped one the height its line clamp leaves (REQ-channel-027.S2).
    return this.getAttribute('data-measure') === 'natural' ? 120 : 40;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
}
