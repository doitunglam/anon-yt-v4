/* global module, document, window, getComputedStyle, requestAnimationFrame, performance, setTimeout, clearTimeout, console */
/**
 * Freeze motion and wait for the final layout before Backstop takes a screenshot. Storybook's
 * ready flag marks the end of play, not font loading or ResizeObserver-driven layout. A fixed
 * delay and two frames can therefore capture a transient document height on a busy CI runner.
 */
module.exports = async (page, scenario, viewport) => {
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

  // Emit diagnostics for suspicious FadeClamp false positives (zero pixel impact).
  const diag = await page.evaluate((scenarioLabel) => {
    const clampedRoots = [...document.querySelectorAll('[data-clamped="true"]')];
    if (clampedRoots.length === 0) return null;
    const isChannelsList =
      typeof scenarioLabel === 'string' && scenarioLabel.includes('ChannelsListPage');
    const items = clampedRoots.map((root) => {
      const el = root.firstElementChild;
      const nat = root.querySelector('[data-measure="natural"]');
      const cl = root.querySelector('[data-measure="clamped"]');
      const lines = Number(cl?.getAttribute('data-lines') ?? 0);
      return {
        text: (el?.textContent ?? '').slice(0, 60),
        lines,
        rootRect: root.getBoundingClientRect().toJSON(),
        elSH: el?.scrollHeight ?? -1,
        elCH: el?.clientHeight ?? -1,
        elCW: el?.clientWidth ?? -1,
        natH: nat?.clientHeight ?? -1,
        natW: nat?.clientWidth ?? -1,
        natRect: nat?.getBoundingClientRect().toJSON() ?? null,
        clH: cl?.clientHeight ?? -1,
        clW: cl?.clientWidth ?? -1,
        clRect: cl?.getBoundingClientRect().toJSON() ?? null,
        natDisp: nat ? getComputedStyle(nat).display : '',
        clDisp: cl ? getComputedStyle(cl).display : '',
        clLC: cl ? getComputedStyle(cl).webkitLineClamp : '',
        elFont: el ? getComputedStyle(el).fontFamily : '',
        elLH: el ? getComputedStyle(el).lineHeight : '',
        natStyle: nat?.getAttribute('style') ?? '',
        clStyle: cl?.getAttribute('style') ?? '',
      };
    });
    const suspicious = isChannelsList || items.some((item) => item.lines >= 2 && item.elCH <= 28);
    if (!suspicious) return null;
    const fonts = [...document.fonts].map((f) => ({
      family: f.family,
      weight: f.weight,
      status: f.status,
    }));
    const sheets = [...document.styleSheets].map((s) => ({
      href: s.href ? s.href.split('/').pop() : 'inline',
      disabled: s.disabled,
    }));
    return {
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      dpr: window.devicePixelRatio,
      bodyClass: document.body.className,
      fontsStatus: document.fonts.status,
      fonts,
      sheets,
      items,
      log: window.__fadeClampLog ?? [],
    };
  }, scenario?.label ?? '');

  if (diag) {
    console.log(
      `[FadeClamp-DIAG] ${scenario?.label ?? 'unknown'} (${viewport?.label ?? 'unknown'}): ${JSON.stringify(diag)}`,
    );
  }
};
