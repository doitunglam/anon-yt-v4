/* global module, requestAnimationFrame */
/**
 * Freezes CSS animations and transitions before BackstopJS captures a story.
 *
 * BackstopJS screenshots `document` after `scenarioDefaults.delay`, so any CSS animation is caught
 * at whatever phase a wall-clock timer happens to land on. Mantine's `Loader` spins continuously
 * (0.8s–1.2s per turn), so the four stories that show a pending spinner — `ChannelsListPage`
 * create-pending, the two `ToastProvider` pending states and `ToastStatus` pending — differed from
 * their own baseline by 0.02–0.05% on every run: the same pixels except the rotating arc. The gate
 * could never pass twice on the same baselines, and a re-approve only moved the flake.
 *
 * Pinning every animation and transition to its first frame makes those captures reproducible, and
 * it does not hide a layout or contrast defect: a frozen spinner is still painted in its real
 * colour at its real size, and every static surface is untouched. The runner sets
 * `paths.engine_scripts` to this directory (`visual/engine_scripts`) so the hook ships with the
 * visual layer instead of the gitignored `backstop_data` output.
 */

module.exports = async (page) => {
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

  // Let the frozen first frame paint before the delay and the screenshot that follow.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
};
