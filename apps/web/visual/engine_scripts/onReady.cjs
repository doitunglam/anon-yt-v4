/* global module, document, HTMLElement, getComputedStyle, requestAnimationFrame, performance, setTimeout, clearTimeout */
/**
 * Freeze motion and wait for the final layout before Backstop takes a screenshot. Storybook's
 * ready flag marks the end of play, not font loading or ResizeObserver-driven layout. A fixed
 * delay and two frames can therefore capture a transient document height on a busy CI runner.
 */
module.exports = async (page, scenario) => {
  const state = await page.$eval('#storybook-root', (root) =>
    root.getAttribute('data-story-ready'),
  );
  if (state !== 'true') throw new Error(`Story play failed (data-story-ready=${state})`);
  // A play that ends on a control it opened and closed leaves that control focused; the capture is
  // the page at rest (`BLUR_FOCUS_STORIES` in backstop.config.cjs).
  if (scenario?.blurFocus) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  }
  // A sized composition root can still have blank content. Require its own frame-zero paint
  // signal, visible text, beat markers and an idle Remotion buffer state before capture.
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-preview-frame]')].every((frame) => {
      const composition = frame.querySelector('[data-preview-composition]');
      const content = composition?.matches('[data-preview-painted="true"]')
        ? composition
        : composition?.querySelector('[data-preview-painted="true"]');
      const compositionBounds = composition?.getBoundingClientRect();
      const textNodes = [...(content?.querySelectorAll('*') ?? [])].filter((element) => {
        const bounds = element.getBoundingClientRect();
        let visible = true;
        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
          const style = getComputedStyle(ancestor);
          const opacity = style.opacity === '' ? 1 : Number(style.opacity);
          if (opacity <= 0 || style.visibility === 'hidden' || style.display === 'none') {
            visible = false;
            break;
          }
        }
        return element.textContent?.trim() && bounds.width > 0 && bounds.height > 0 && visible;
      });
      const beat = content?.querySelector('[data-beat]');
      const beatBounds = beat?.getBoundingClientRect();
      return (
        compositionBounds &&
        compositionBounds.width > 0 &&
        compositionBounds.height > 0 &&
        textNodes.length > 0 &&
        beatBounds &&
        beatBounds.width > 0 &&
        beatBounds.height > 0 &&
        frame.getAttribute('data-preview-buffering') === 'false'
      );
    }),
  );
  await page.addStyleTag({
    content: `*,
*::before,
*::after {
  animation: none !important;
  transition: none !important;
  animation-delay: 0s !important;
  animation-duration: 0s !important;
}`,
  });

  await page.evaluate(async () => {
    // Bound the entire wait: an unsettled story must fail instead of hanging the visual suite.
    let timer;
    try {
      await Promise.race([
        (async () => {
          // Code can appear only after a story's play function opens its editor. Explicitly load
          // the bundled face so the capture never depends on a fallback or a late font swap.
          const mono = await document.fonts.load('400 12px "JetBrains Mono"', 'editor-notes');
          if (!mono.length) throw new Error('JetBrains Mono is unavailable for visual capture');
          await document.fonts.ready;
          await Promise.all(
            [...document.images].map((image) => image.decode().catch(() => undefined)),
          );

          await new Promise((resolve) => {
            let previous = '';
            let stableSince = performance.now();
            const check = () => {
              const root = document.documentElement;
              const body = document.body;
              const bounds = body.getBoundingClientRect();
              const size = [
                root.scrollWidth,
                root.scrollHeight,
                body.scrollWidth,
                body.scrollHeight,
                bounds.width,
                bounds.height,
              ].join(':');
              const finiteMotion = document.getAnimations().some((animation) => {
                const timing = animation.effect?.getComputedTiming();
                return (
                  animation.playState === 'running' && timing && Number.isFinite(timing.endTime)
                );
              });
              if (size !== previous || finiteMotion) {
                previous = size;
                stableSince = performance.now();
              }
              if (performance.now() - stableSince >= 500) resolve();
              else requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          });
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Visual layout did not settle within 10 seconds')),
            10000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  });
};
