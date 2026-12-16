/* global module, require, console, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Node preloads this CommonJS module. */
// Backstop's logger concatenates non-Error rejections into "[object Object]". Preserve the
// original failure and its capture context before its CLI turns it into a nonzero exit status.
const Module = require('node:module');
const { AsyncLocalStorage } = require('node:async_hooks');
const captureContext = new AsyncLocalStorage();
const { inspect } = require('node:util');

function formatRejection(error) {
  let json;
  try {
    json = JSON.stringify(error, (_, value) =>
      value instanceof Error
        ? Object.fromEntries(Object.getOwnPropertyNames(value).map((key) => [key, value[key]]))
        : value,
    );
  } catch {
    json = 'unserializable';
  }
  return `Backstop capture failure\nJSON: ${json}\ninspect: ${inspect(error, { depth: 5 })}`;
}

function withDetailedErrors(logger) {
  const original = logger.error;
  logger.error = (error) => original(typeof error === 'string' ? error : formatRejection(error));
  return logger;
}

function withCaptureContext(runCapture) {
  return async (view) => {
    try {
      return await captureContext.run(
        { scenario: view.scenario?.label, viewport: view.viewport?.label },
        () => runCapture(view),
      );
    } catch (error) {
      const details = { scenario: view.scenario?.label, viewport: view.viewport?.label, error };
      console.error(formatRejection(details));
      throw error;
    }
  };
}

function observeBrowser(browser, context, write = (message) => console.error(message)) {
  const emit = (event, details = {}) => {
    write(JSON.stringify({ timestamp: new Date().toISOString(), ...context, event, ...details }));
  };
  let closing = false;
  let lastStderrLine = '';
  if (typeof browser.close === 'function') {
    const close = browser.close.bind(browser);
    browser.close = async (...args) => {
      closing = true;
      return close(...args);
    };
  }
  browser.on('disconnected', () => {
    emit('browser.disconnected');
    if (!closing) {
      const scenario = context?.scenario ?? 'unknown scenario';
      const viewport = context?.viewport ? ` (${context.viewport})` : '';
      write(
        `Capture failed with browser.disconnected: ${scenario}${viewport} | last browser.stderr: ${lastStderrLine || '(none)'}`,
      );
    }
  });
  browser.process()?.stderr?.on('data', (chunk) => {
    const message = String(chunk);
    const lines = message
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length > 0) {
      lastStderrLine = lines[lines.length - 1];
    }
    emit('browser.stderr', { message });
  });
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...args) => {
    const page = await newPage(...args);
    for (const event of ['crash', 'close', 'error', 'pageerror']) {
      page.on(event, (error) =>
        emit(`page.${event}`, { url: page.url(), message: error?.stack ?? String(error ?? '') }),
      );
    }
    for (const event of ['framenavigated', 'framedetached']) {
      page.on(event, (frame) => emit(`page.${event}`, { url: frame.url(), pageUrl: page.url() }));
    }
    const goto = page.goto.bind(page);
    page.goto = async (url, ...options) => {
      emit('page.goto', { url, pageUrl: page.url() });
      try {
        return await goto(url, ...options);
      } catch (error) {
        emit('page.goto.error', {
          url,
          pageUrl: page.url(),
          message: error?.stack ?? String(error),
        });
        throw error;
      }
    };
    return page;
  };
  return browser;
}

// Only installed in the Backstop container via NODE_OPTIONS; tests import the helpers directly.
if (process.env.BACKSTOP_CAPTURE_DIAGNOSTICS === '1') {
  const load = Module._load;
  Module._load = function (request, parent, ...rest) {
    const result = load.call(this, request, parent, ...rest);
    if (request === 'puppeteer' && parent?.filename.endsWith('/core/util/runPuppet.js')) {
      return new Proxy(result, {
        get(target, key) {
          if (key !== 'launch') return target[key];
          return async (options) =>
            observeBrowser(
              await target.launch({
                ...options,
                args: Array.isArray(options?.args) ? [...options.args] : options?.args,
                dumpio: true,
              }),
              captureContext.getStore(),
            );
        },
      });
    }
    if (request === '../util/logger' && parent?.filename.endsWith('/core/command/index.js')) {
      return (...args) => withDetailedErrors(result(...args));
    }
    if (request === './runPuppet' && parent?.filename.endsWith('/core/util/createBitmaps.js')) {
      return withCaptureContext(result);
    }
    return result;
  };
}
module.exports = { formatRejection, withCaptureContext, withDetailedErrors, observeBrowser };
