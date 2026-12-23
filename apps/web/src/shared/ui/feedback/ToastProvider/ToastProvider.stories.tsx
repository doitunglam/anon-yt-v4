import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Card, Group, Stack, Title } from '@mantine/core';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import { expectHeldForCapture, holdToastForCapture } from '../../../../../.storybook/capture';
import preview from '../../../../../.storybook/preview';
import { useActionToast } from '../useActionToast';
import { ToastProvider } from './ToastProvider';
import { TID, UI } from '../../lib/test-ids';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-015: the action-toast states a person sees —
 * a pending toast, the same toast settling to success, and an error toast that waits for its
 * dismissal. The stories drive `useActionToast`, the wrapper every channel write uses, inside the
 * preview's real `ToastProvider`.
 *
 * The preview decorators already mount `ToastProvider`, so the demo consumes that context instead
 * of adding a second provider.
 */

interface ToastDemoProps {
  /** The action `runWithToast` runs; a promise that never settles keeps the pending toast. */
  action: () => Promise<string>;
  /** Runs once after mount, so the story opens on its toast state. */
  drive: () => Promise<void>;
}

function ToastDemo({ action, drive }: ToastDemoProps): ReactNode {
  const { runWithToast } = useActionToast();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);

  return (
    <Stack gap="lg">
      <Card component="section">
        <Stack gap="md">
          <Title order={2} size="h4">
            Action feedback
          </Title>
          <Group>
            <Button
              type="button"
              onClick={() => {
                void runWithToast(action, {
                  pending: 'Saving…',
                  success: 'Saved',
                  errorPrefix: 'Could not save changes',
                }).catch(() => {});
              }}
            >
              Start save
            </Button>
          </Group>
        </Stack>
      </Card>
    </Stack>
  );
}

/**
 * The live toast region (`UI.toastRegion`). Notifications render in a portal outside the story
 * root, so toasts are located on the whole document.
 */
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const findToastRegion = () => screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const allToastRegions = () =>
  screen.getAllByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const queryToastRegion = () =>
  screen.queryByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const dismissButton = () =>
  screen.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name });

/** The toast item (`TID.toastItem`) in `region` with this `data-status`, or `null`. */
function toastWithStatus(
  region: HTMLElement,
  status: 'pending' | 'success' | 'error',
): HTMLElement | null {
  return (
    within(region)
      .queryAllByTestId(TID.toastItem)
      .find((item) => item.getAttribute('data-status') === status) ?? null
  );
}

/** A promise that never settles: the toast stays in its pending state. */
function heldAction(): () => Promise<string> {
  return () => new Promise<string>(() => {});
}

/** A promise the story settles on demand, so it controls when pending becomes success. */
function controlledAction() {
  let settle: (value: string) => void = () => {};
  const action = () =>
    new Promise<string>((resolve) => {
      settle = resolve;
    });
  return { action, succeed: (value: string) => settle(value) };
}

/**
 * Starts the demo's action and resolves once `check` holds. The demo's own button click is the
 * owner action, exactly as on a channel page.
 */
async function startSave(check: () => Promise<void>): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: 'Start save' }));
  await check();
}

const meta = preview.meta({
  title: 'Shared/ToastProvider',
  component: ToastProvider,
});

/** [REQ-channel-015.S1] A pending toast is in the status region while the action is in flight. */
export const PendingToast = meta.story({
  name: '[REQ-channel-015.S1] Pending toast',
  render: () => <ToastDemo action={heldAction()} drive={() => Promise.resolve()} />,
  play: async ({ step }) => {
    await step('the pending toast is announced in the status region', async () => {
      await startSave(async () =>
        waitFor(() => expect(toastRegion()).toHaveTextContent('Saving…')),
      );
      const region = await findToastRegion();
      await expect(region).toHaveTextContent('Saving…');
      await expect(toastWithStatus(region, 'pending')).not.toBeNull();
      await expect(toastWithStatus(region, 'success')).toBeNull();
    });

    await step('the pending toast stays while the action is unsettled', async () => {
      await expect(toastRegion()).toHaveTextContent('Saving…');
      await expect(toastRegion()).not.toHaveTextContent('Saved');
    });

    await step(
      'B7: the phone dismiss control is exactly 44x44 and the toast keeps its height',
      async () => {
        // `RULE-responsive` / `[UIC-B7]`: below `sm` the dismiss control is a thumb target, and the
        // number that matters is the *border box* (Mantine paints a transparent 1px border on it).
        // This file runs in a real Chromium (`vitest.storybook.config.ts` browser mode), so these are
        // painted pixels, not a jsdom reading of a stylesheet. The runner's iframe is 1200px wide, so
        // the step narrows the iframe itself to a phone viewport and restores it afterwards; importing
        // `@vitest/browser/context` for `page.viewport` would pull its matcher augmentation into the
        // jsdom test program and break `toHaveTextContent(/regex/)` type-checking app-wide.
        const frame = window.frameElement as HTMLIFrameElement | null;
        // Backstop opens the story as a top-level page at its capture viewport; browser-mode tests
        // use an iframe that can be resized to exercise the same phone measurements.
        if (!frame && window.innerWidth !== 375) return;
        const previous = frame ? { width: frame.style.width, height: frame.style.height } : null;
        if (frame) {
          frame.style.width = '375px';
          frame.style.height = '667px';
          await waitFor(() => expect(window.innerWidth).toBe(375));
        }
        try {
          const control = dismissButton();
          const controlBox = control.getBoundingClientRect();
          expect([controlBox.width, controlBox.height]).toEqual([44, 44]);

          // The 44px row is what makes the card 70px tall (12px padding + 1px border on each side),
          // which is the height the phase-1 visual baseline of this story was captured at.
          const toast = toastWithStatus(toastRegion(), 'pending');
          expect(toast).not.toBeNull();
          expect(toast!.getBoundingClientRect().height).toBe(70);
        } finally {
          if (frame && previous) {
            frame.style.width = previous.width;
            frame.style.height = previous.height;
          }
        }
      },
    );
  },
});

/** [REQ-channel-015.S1] The pending toast becomes the success message and none stay pending. */
export const SuccessToast = meta.story({
  name: '[REQ-channel-015.S1] Success toast',
  render: () => {
    const controlled = controlledAction();
    return (
      <ToastDemo
        action={controlled.action}
        drive={async () => {
          await startSave(async () =>
            waitFor(() => expect(toastRegion()).toHaveTextContent('Saving…')),
          );
          controlled.succeed('ok');
        }}
      />
    );
  },
  play: async ({ step }) => {
    await step('the same toast settled to success', async () => {
      await waitFor(() => expect(toastRegion()).toHaveTextContent('Saved'));
      await expect(toastRegion()).not.toHaveTextContent('Saving…');
      await expect(toastWithStatus(toastRegion(), 'success')).not.toBeNull();
    });

    await step('N2: no pending toast is left behind', async () => {
      await expect(toastWithStatus(toastRegion(), 'pending')).toBeNull();
      await expect(allToastRegions()).toHaveLength(1);
    });

    await step('the success toast is still on screen when the capture is taken', async () => {
      // Round 7 F4: the ready signal must resolve while the toast is up, not after its 5 s
      // autoClose (which photographed an empty page). Pausing the auto-close line makes the
      // signal immediate; the product's own timing is untouched.
      await holdToastForCapture(() => screen.queryByTestId(TID.toastAutoCloseProgress));
      expectHeldForCapture(() => screen.queryByTestId(TID.toastAutoCloseProgress));
      await expect(toastWithStatus(toastRegion(), 'success')).not.toBeNull();
      await expect(toastRegion()).toHaveTextContent('Saved');
    });
  },
});

/**
 * [REQ-channel-015.S2] The error toast carries the prefix and the reason, and replaces the pending
 * message instead of stacking a second toast.
 */
export const ErrorToast = meta.story({
  name: '[REQ-channel-015.S2] Error toast',
  render: () => (
    <ToastDemo action={() => Promise.reject(new Error('boom'))} drive={() => Promise.resolve()} />
  ),
  play: async ({ step }) => {
    await step('S2: the toast turns into the error with the server reason', async () => {
      await startSave(async () =>
        waitFor(() => expect(toastRegion()).toHaveTextContent('Could not save changes: boom')),
      );
      const region = toastRegion();
      await expect(region).toHaveTextContent('Could not save changes: boom');
      await expect(region).not.toHaveTextContent('Saving…');
      await expect(toastWithStatus(region, 'error')).not.toBeNull();
      await expect(toastWithStatus(region, 'pending')).toBeNull();
      await expect(allToastRegions()).toHaveLength(1);
    });
  },
});

/**
 * [REQ-channel-015.S3] An error toast waits for the owner and `Dismiss notification` removes it.
 * Interaction-only: the error surface itself is `ErrorToast`.
 */
export const ErrorToastDismissed = meta.story({
  name: '[REQ-channel-015.S3] Error toast stays until dismissed',
  tags: ['no-visual'],
  render: () => (
    <ToastDemo action={() => Promise.reject(new Error('boom'))} drive={() => Promise.resolve()} />
  ),
  play: async ({ step }) => {
    await step('N1: the error toast is still shown before the owner acts', async () => {
      await startSave(async () =>
        waitFor(() => expect(toastRegion()).toHaveTextContent('Could not save changes: boom')),
      );
      await expect(toastRegion()).toHaveTextContent('Could not save changes: boom');
      await expect(dismissButton()).toBeInTheDocument();
    });

    await step('Dismiss notification removes the toast', async () => {
      await userEvent.click(dismissButton());
      await waitFor(() => expect(queryToastRegion()).toBeNull());
      await expect(screen.queryByText('Could not save changes: boom')).toBeNull();
    });
  },
});
