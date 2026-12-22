import { page } from 'vitest/browser';

export function setStoryViewport(width, height) {
  return page.viewport(width, height);
}
