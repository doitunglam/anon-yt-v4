import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const onBefore = require('../../visual/engine_scripts/onBefore.cjs') as (page: {
  bringToFront: () => Promise<void>;
}) => Promise<void>;
export const onReady = require('../../visual/engine_scripts/onReady.cjs') as (page: {
  $eval: () => Promise<string>;
  addStyleTag: () => Promise<void>;
  waitForFunction: (predicate: () => boolean) => Promise<unknown>;
}) => Promise<void>;
