import { Button, MantineProvider } from '@mantine/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { vitestAliases } from '../../../../../.storybook/vitest-aliases';
import { renderWithProviders } from '../../../../test/render';
import { useActionToast } from '../../feedback/useActionToast';
import { ToastProvider } from '../../feedback/ToastProvider';
import { TID, UI } from '../../lib/test-ids';
import { EditorModal } from './EditorModal';

function SavingDialog() {
  const { runWithToast } = useActionToast();
  return (
    <EditorModal opened onClose={() => undefined} title="Edit thing" closeLabel="Close editor">
      <Button
        onClick={() =>
          void runWithToast(() => Promise.resolve(), {
            pending: 'Saving thing…',
            success: 'Thing saved',
            errorPrefix: 'Could not save thing',
          })
        }
      >
        Save thing
      </Button>
    </EditorModal>
  );
}

/** True when `node` or an ancestor is hidden from assistive technology while the dialog is open. */
function hiddenFromAssistiveTech(node: Element): boolean {
  for (let el: Element | null = node; el; el = el.parentElement) {
    if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) return true;
  }
  return false;
}

describe('EditorModal', () => {
  it('[DR5] slides the editor from its edge with a nonzero transition', async () => {
    render(
      <MantineProvider>
        <ToastProvider>
          <EditorModal
            opened
            onClose={() => undefined}
            title="Edit thing"
            closeLabel="Close editor"
          >
            <Button>Save thing</Button>
          </EditorModal>
        </ToastProvider>
      </MantineProvider>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Edit thing' });
    expect(dialog.style.transitionProperty).toContain('transform');
    expect(dialog.style.transitionDuration).not.toBe('0ms');
  });
  it('[REQ-video-ui-008.S2] [UIC-C4] a toast raised inside the dialog lives in the dialog subtree, announced while the modal is open', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SavingDialog />);
    const dialog = await screen.findByRole('dialog', { name: 'Edit thing' });

    await user.click(screen.getByRole('button', { name: 'Save thing' }));
    await waitFor(() => expect(screen.getByTestId(TID.toastItem)).toHaveTextContent('Thing saved'));

    const region = screen.getByRole(UI.toastRegion.role, { hidden: true });
    expect(region.closest('[role="dialog"]')).toBe(dialog);
    expect(dialog).toContainElement(screen.getByTestId(TID.toastItem));
    expect(hiddenFromAssistiveTech(region)).toBe(false);
    expect(region).toHaveAttribute('aria-live', 'polite');
  });
});

describe('Storybook build', () => {
  it('has a browser stand-in for every Vitest entry point a story can reach', () => {
    const sources = import.meta.glob<string>(
      ['../../../../**/*.stories.tsx', '../../../../**/story-*.{ts,mjs}', '../../../../test/*.ts'],
      { query: '?raw', import: 'default', eager: true },
    );
    // The Vitest setup files never reach the Storybook build.
    const imported = Object.entries(sources)
      .filter(([path]) => !/setup\.ts$/.test(path))
      .flatMap(([, source]) => [...source.matchAll(/from '(vitest[^']*)'/g)].map(([, id]) => id!));
    const aliases = vitestAliases('.storybook');

    expect(imported).toContain('vitest/browser');
    expect(imported.filter((id) => !aliases.some(({ find }) => find.test(id)))).toEqual([]);
  });
});
