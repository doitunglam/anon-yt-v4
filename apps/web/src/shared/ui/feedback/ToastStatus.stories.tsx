import { useState, type ReactNode } from 'react';
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test';
import { expectHeldForCapture, holdToastForCapture } from '../../../../.storybook/capture';
import preview from '../../../../.storybook/preview';
import { EditorModal } from '../overlays/EditorModal';
import { TID, UI } from '../lib/test-ids';
import { ToastProvider } from './ToastProvider';
import { useActionToast } from './useActionToast';

/**
 * UI & Visual layers (docs/testing-guide.md §6) for REQ-channel-026.S5: action toasts at mobile
 * viewport must render `TID.toastItem` inside `UI.toastRegion` with `data-status="pending"`,
 * `"success"`, or `"error"`, and status-specific visual semantics (`pending` = blue + `Loader`,
 * `success` = teal + `CheckIcon`, `error` = red + `WarningCircleIcon`) in both page toasts and
 * dialog status bands.
 */

function inspectToastVisual(item: HTMLElement) {
  const accentRoles = new Set<string>();
  const statusIcons = new Set<string>();
  let hasLoader = false;

  const inspectEl = (el: Element) => {
    const style = el.getAttribute('style') ?? '';
    for (const match of style.matchAll(/--mantine-color-(cobalt|teal|red)\b/g)) {
      if (match[1]) accentRoles.add(match[1]);
    }
    const cls = el.getAttribute('class') ?? '';
    if (cls.includes('mantine-Loader-root') || style.includes('--loader-color')) {
      hasLoader = true;
    }
    if (el.tagName.toLowerCase() === 'svg' && !el.closest('button')) {
      const icon = el.getAttribute('data-icon');
      if (icon) statusIcons.add(icon);
    }
  };

  inspectEl(item);
  const walker = document.createTreeWalker(item, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    inspectEl(node as Element);
    node = walker.nextNode();
  }

  return {
    accentRoles: [...accentRoles],
    statusIcons: [...statusIcons],
    hasLoader,
  };
}

interface ToastStatusDemoProps {
  mode: 'pending' | 'success' | 'error';
  inDialog?: boolean;
}

function ToastStatusDemo({ mode, inDialog = false }: ToastStatusDemoProps): ReactNode {
  const { runWithToast } = useActionToast();
  const [statusLabel, setStatusLabel] = useState('Idle');

  function trigger() {
    if (mode === 'pending') {
      setStatusLabel('Pending');
      void runWithToast(() => new Promise<string>(() => {}), {
        pending: 'Saving…',
        success: 'Saved',
        errorPrefix: 'Could not save changes',
      }).catch(() => {});
      return;
    }

    if (mode === 'success') {
      setStatusLabel('Success');
      void runWithToast(async () => 'ok', {
        pending: 'Saving…',
        success: 'Saved',
        errorPrefix: 'Could not save changes',
      }).catch(() => {});
      return;
    }

    setStatusLabel('Error');
    void runWithToast(
      async () => {
        throw new Error('Server rejected write');
      },
      {
        pending: 'Saving…',
        success: 'Saved',
        errorPrefix: 'Could not save changes',
      },
    ).catch(() => {});
  }

  const controls = (
    <div style={{ padding: 16 }}>
      <button type="button" onClick={trigger}>
        Trigger toast ({statusLabel})
      </button>
    </div>
  );

  if (inDialog) {
    return (
      <EditorModal opened onClose={fn()} title="Edit channel" closeLabel="Close edit channel">
        {controls}
      </EditorModal>
    );
  }

  return controls;
}

/** The toast's auto-close progress line, or `null` when the toast never closes itself. */
const progressLine = () => screen.queryByTestId(TID.toastAutoCloseProgress);

/** `animation-play-state` of the progress line, read from the real (Chromium) computed style. */
const progressPlayState = () => {
  const line = progressLine();
  return line ? window.getComputedStyle(line).animationPlayState : null;
};

const meta = preview.meta({
  title: 'Shared/ToastStatus',
  component: ToastProvider,
  globals: {
    viewport: { value: 'mobile1', isRotated: false },
  },
});

export const PendingToastStatus = meta.story({
  name: '[REQ-channel-026.S5] [REQ-channel-015.S5] Toast item exposes data-status pending on mobile',
  render: () => <ToastStatusDemo mode="pending" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const region = screen.getByRole(UI.toastRegion.role);
      expect(region).toBeInTheDocument();
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'pending');
      const visual = inspectToastVisual(item);
      expect(visual.hasLoader).toBe(true);
      expect(visual.accentRoles).toContain('cobalt');
      // A pending toast never closes itself, so it draws no auto-close line (REQ-channel-015).
      expect(progressLine()).toBeNull();
    });
  },
});

export const SuccessToastStatus = meta.story({
  name: '[REQ-channel-026.S5] [REQ-channel-015.S5] Toast item exposes data-status success on mobile',
  render: () => <ToastStatusDemo mode="success" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const region = screen.getByRole(UI.toastRegion.role);
      expect(region).toBeInTheDocument();
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'success');
      const visual = inspectToastVisual(item);
      expect(visual.hasLoader).toBe(false);
      expect(visual.accentRoles).toContain('teal');
      expect(visual.statusIcons).toContain('check');
      // The self-closing success toast draws the line that drains over its autoClose window.
      const line = progressLine();
      expect(line).not.toBeNull();
      expect(line!.style.getPropertyValue('--toast-progress-duration')).toBe('5000ms');
    });
    // Round 7 F4: hold the toast for the capture instead of letting its 5 s autoClose outrun the
    // ready signal; the story then still shows the success toast with its progress line.
    await holdToastForCapture(progressLine);
    expectHeldForCapture(progressLine);
    expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'success');
  },
});

export const ErrorToastStatus = meta.story({
  name: '[REQ-channel-026.S5] [REQ-channel-015.S5] Toast item exposes data-status error on mobile',
  render: () => <ToastStatusDemo mode="error" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const region = screen.getByRole(UI.toastRegion.role);
      expect(region).toBeInTheDocument();
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'error');
      const visual = inspectToastVisual(item);
      expect(visual.hasLoader).toBe(false);
      expect(visual.accentRoles).toContain('red');
      expect(visual.statusIcons).toContain('warning-circle');
      // An error toast waits for the owner, so it draws no auto-close line (REQ-channel-015 N1).
      expect(progressLine()).toBeNull();
    });
  },
});

/**
 * [REQ-channel-015.S5] The line pauses while the toast holds focus and restarts when focus leaves,
 * so a reader never loses a toast mid-sentence. Interaction-only: the paused frame is
 * pixel-identical to the running first frame the visual layer captures.
 *
 * The pause rule is `.toast:hover, .toast:focus-within`. This story drives the focus branch, which
 * is real DOM state in the browser; the hover branch needs the OS-level pointer, which a synthetic
 * `userEvent.hover` cannot move, so the unit test covers the restart-on-leave by element identity
 * instead (`ToastProvider.test.tsx`).
 */
export const SuccessToastProgressPausesOnFocus = meta.story({
  name: '[REQ-channel-015.S5] Success toast progress pauses on focus',
  tags: ['no-visual'],
  render: () => <ToastStatusDemo mode="success" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'success');
    });
    expect(progressPlayState()).not.toBe('paused');

    const before = progressLine();
    const dismiss = screen.getByRole(UI.toastDismissButton.role, {
      name: UI.toastDismissButton.name,
    });
    // Focus sits inside the toast, so `.toast:focus-within` pauses the drain without dismissing.
    dismiss.focus();
    await waitFor(async () => {
      expect(progressPlayState()).toBe('paused');
    });

    dismiss.blur();
    await waitFor(async () => {
      // The line remounts under a new key on leave, replaying the drain from the full width.
      expect(progressLine()).not.toBe(before);
      expect(progressPlayState()).not.toBe('paused');
    });
  },
});

export const DialogBandSuccessToastStatus = meta.story({
  name: '[REQ-channel-026.S5] Dialog status band renders teal accent and CheckIcon on success',
  tags: ['no-visual'],
  render: () => <ToastStatusDemo mode="success" inDialog />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'success');
      const visual = inspectToastVisual(item);
      expect(visual.hasLoader).toBe(false);
      expect(visual.accentRoles).toContain('teal');
      expect(visual.statusIcons).toContain('check');
    });
  },
});

export const DialogBandErrorToastStatus = meta.story({
  name: '[REQ-channel-026.S5] Dialog status band renders red accent and WarningCircleIcon on error',
  tags: ['no-visual'],
  render: () => <ToastStatusDemo mode="error" inDialog />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'error');
      const visual = inspectToastVisual(item);
      expect(visual.hasLoader).toBe(false);
      expect(visual.accentRoles).toContain('red');
      expect(visual.statusIcons).toContain('warning-circle');
    });
  },
});
