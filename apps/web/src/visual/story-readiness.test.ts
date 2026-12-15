import { describe, expect, it } from 'vitest';
import { markStoryFinished } from './story-readiness';

describe('story readiness', () => {
  it('[REQ-series-ui-001.S2] marks a successful play ready and a failed play as an error', () => {
    const canvas = document.createElement('div');
    markStoryFinished(canvas, 'success');
    expect(canvas.getAttribute('data-story-ready')).toBe('true');
    markStoryFinished(canvas, 'error');
    expect(canvas.getAttribute('data-story-ready')).toBe('error');
  });
});
