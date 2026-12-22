/* global module, document */
// A fresh Puppeteer page starts behind Chromium's initial blank tab. Activate it before Storybook
// runs play: native focus events let user-event prepare the input before it synthesizes typing.
// Also disable Chromium's asynchronous spellcheck chrome before navigation so visual captures never
// depend on dictionary load or spellcheck-paint timing.
module.exports = async (page) => {
  await page.bringToFront();
  await page.evaluateOnNewDocument?.(() => {
    const disable = () => {
      if (document.documentElement) document.documentElement.spellcheck = false;
    };
    if (document.documentElement) disable();
    else document.addEventListener('DOMContentLoaded', disable, { once: true });
  });
};
