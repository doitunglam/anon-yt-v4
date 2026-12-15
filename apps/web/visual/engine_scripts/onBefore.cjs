/* global module */
// A fresh Puppeteer page starts behind Chromium's initial blank tab. Activate it before Storybook
// runs play: native focus events let user-event prepare the input before it synthesizes typing.
module.exports = async (page) => {
  await page.bringToFront();
};
