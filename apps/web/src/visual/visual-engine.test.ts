import { describe, expect, it, vi } from 'vitest';
import { onBefore, onReady } from './visual-engine';

describe('visual capture engine', () => {
  it('[REQ-series-ui-001.S2] activates the story page before navigation', async () => {
    const bringToFront = vi.fn(async () => {});
    await onBefore({ bringToFront });
    expect(bringToFront).toHaveBeenCalledOnce();
  });

  it('[REQ-series-ui-001.S2] refuses to capture a failed play', async () => {
    const addStyleTag = vi.fn(async () => {});
    await expect(onReady({ $eval: async () => 'error', addStyleTag })).rejects.toThrow(
      'Story play failed',
    );
    expect(addStyleTag).not.toHaveBeenCalled();
  });
});
