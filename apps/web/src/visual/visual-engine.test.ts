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
    await expect(
      onReady({ $eval: async () => 'error', addStyleTag, waitForFunction: async () => {} }),
    ).rejects.toThrow('Story play failed');
    expect(addStyleTag).not.toHaveBeenCalled();
  });
  it('[REQ-playbook-ui-005.S1] waits for every preview composition before capture', async () => {
    const frame = document.createElement('div');
    frame.setAttribute('data-preview-frame', '');
    document.body.append(frame);
    let check: (() => boolean) | undefined;
    const page = {
      $eval: async () => 'true',
      addStyleTag: async () => {},
      waitForFunction: async (predicate: () => boolean) => {
        check = predicate;
        expect(predicate()).toBe(false);
        frame.innerHTML = '<div data-preview-composition></div>';
        frame.firstElementChild!.getBoundingClientRect = () =>
          ({ width: 100, height: 100 }) as DOMRect;
        expect(predicate()).toBe(true);
        throw new Error('composition checked');
      },
    };
    await expect(onReady(page)).rejects.toThrow('composition checked');
    expect(check).toBeDefined();
    frame.remove();
  });
});
