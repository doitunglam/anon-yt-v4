/* global module */
/**
 * Puppeteer launch options for BackstopJS (`visual/backstop.config.cjs`).
 *
 * Kept in its own CommonJS module so unit tests can verify `engineOptions.args` without
 * requiring a built `storybook-static/index.json`.
 */
module.exports = {
  // GWP-ASan aborts the browser on a heap use-after-free sampled inside Chrome 120, not inside app
  // code (crash_handler.cc(101) -> browser.disconnected -> "Navigating frame was detached").
  // BackstopJS's runPuppet.js shallow-copies engineOptions across all scenario launches, and
  // Puppeteer's ChromeLauncher.defaultArgs() mutates options.args in place by splicing out
  // `--disable-features=...`. Returning a fresh array via a getter ensures every launch gets it.
  get args() {
    return [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-features=GwpAsanMalloc,GwpAsanPartitionAlloc',
    ];
  },
  gotoParameters: { waitUntil: 'networkidle0' },
};
