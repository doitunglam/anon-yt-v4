import { describe, expect, it, vi } from 'vitest';
import { onBefore, onReady } from './visual-engine';

describe('visual capture engine', () => {
  it('[REQ-series-ui-001.S2] activates the story page and disables spellcheck before navigation', async () => {
    const bringToFront = vi.fn(async () => {});
    const evaluateOnNewDocument = vi.fn(async (fn: () => void) => {
      fn();
    });
    document.documentElement.removeAttribute('spellcheck');
    await onBefore({ bringToFront, evaluateOnNewDocument });
    expect(bringToFront).toHaveBeenCalledOnce();
    expect(evaluateOnNewDocument).toHaveBeenCalledOnce();
    expect(document.documentElement.spellcheck).toBe(false);
    document.documentElement.removeAttribute('spellcheck');
  });

  it('[REQ-series-ui-001.S2] refuses to capture a failed play', async () => {
    const addStyleTag = vi.fn(async () => {});
    await expect(
      onReady({ $eval: async () => 'error', addStyleTag, waitForFunction: async () => {} }),
    ).rejects.toThrow('Story play failed');
    expect(addStyleTag).not.toHaveBeenCalled();
  });
  it('[REQ-playbook-ui-005.S1] rejects a sized but blank preview until frame-zero content paints', async () => {
    const frame = document.createElement('div');
    frame.setAttribute('data-preview-frame', '');
    frame.setAttribute('data-preview-buffering', 'false');
    const playerLayer = document.createElement('div');
    playerLayer.style.opacity = '0';
    const composition = document.createElement('div');
    composition.setAttribute('data-preview-composition', '');
    composition.getBoundingClientRect = () => ({ width: 100, height: 56 }) as DOMRect;
    frame.append(composition);
    playerLayer.append(frame);
    document.body.append(playerLayer);

    // The former contract accepted a nonzero-sized Remotion root even with no painted children.
    expect(composition.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(composition.querySelector('[data-preview-painted="true"]')).toBeNull();
    let predicate: (() => boolean) | undefined;
    const page = {
      $eval: async () => 'true',
      addStyleTag: async () => {},
      waitForFunction: async (check: () => boolean) => {
        predicate = check;
        expect(check()).toBe(false);
        composition.innerHTML =
          '<span>Number Lands</span><span>$4.2B</span><div data-beat="land">Land</div>';
        for (const child of composition.querySelectorAll('*')) {
          child.getBoundingClientRect = () => ({ width: 40, height: 20 }) as DOMRect;
          (child as HTMLElement).style.opacity = '1';
        }
        composition.setAttribute('data-preview-painted', 'true');
        // A premounted Remotion layer can have a sized, populated root while still hidden.
        expect(check()).toBe(false);
        playerLayer.style.opacity = '1';
        expect(check()).toBe(true);
        throw new Error('content painted');
      },
    };
    await expect(onReady(page)).rejects.toThrow('content painted');
    expect(predicate).toBeDefined();
    playerLayer.remove();
  });
});
