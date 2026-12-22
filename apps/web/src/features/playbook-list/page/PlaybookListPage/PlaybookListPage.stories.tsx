import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { ResolveSceneNeedOutput } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import { createMockApiClient } from '../../../../test/mock-api';
import {
  APPROVED_NUMBER_LANDS,
  CREATED_SCENE_NEED,
  PROPOSED_MECHANISM_FLOW,
  PULLED_SCENE_NEED,
  STRESS_MOVES,
} from './playbook-list-fixtures';
import { PlaybookListPage } from './PlaybookListPage';

/**
 * UI layer (`docs/testing-guide.md` §6) for `REQ-playbook-013`, `REQ-playbook-ui-001`, and
 * `REQ-playbook-ui-002`: one story per library-page and `Test scene need` drawer state, each with a
 * `play` interaction test using `UI`/`TID` identities (zero CSS class locators).
 */

const meta = preview.meta({
  title: 'Features/PlaybookListPage',
  component: PlaybookListPage,
  args: { onSelectMove: fn() },
});

/** [REQ-playbook-013.S1] [REQ-playbook-ui-001.S3] Library loading skeleton, no inline form. */
export const Loading = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-001.S3] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ playbookListMoves: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByTestId(TID.playbookListLoading)).toBeInTheDocument();
    await expect(canvas.queryByTestId(TID.playbookEmptyState)).toBeNull();
    await expect(
      canvas.getByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
    ).toBeEnabled();
    await expect(canvas.queryByLabelText(UI.sceneNeedIntentInput.name)).toBeNull();
  },
});

/** [REQ-playbook-013.S2] [REQ-playbook-ui-001.S3] Empty library state with Test scene need. */
export const Empty = meta.story({
  name: '[REQ-playbook-013.S2] [REQ-playbook-ui-001.S3] Empty',
  parameters: {
    apiClient: () => createMockApiClient({ playbookListMoves: async () => [] }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const empty = await canvas.findByTestId(TID.playbookEmptyState);
    await expect(within(empty).getByText('No moves yet', { exact: true })).toBeInTheDocument();
    await expect(
      canvas.getAllByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name })[0],
    ).toBeEnabled();
    await expect(canvas.queryAllByTestId(TID.playbookMoveCard)).toHaveLength(0);
  },
});

/** [REQ-playbook-013.S1] [REQ-playbook-ui-001.S3] Library load failure with server reason. */
export const LoadError = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-001.S3] Load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: () => Promise.reject(new Error('Database unreachable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const alert = await canvas.findByTestId(TID.playbookListError);
    await expect(alert).toHaveRole('alert');
    await expect(alert).toHaveTextContent(/Database unreachable/);
    await expect(canvas.queryAllByTestId(TID.playbookMoveCard)).toHaveLength(0);
    await expect(canvas.queryByTestId(TID.playbookEmptyState)).toBeNull();
  },
});

/**
 * [REQ-playbook-013.S1] [REQ-playbook-ui-001.S4] Populated flat `ClickableCard`s with Studio desk
 * token grammar and zero unrequested counts.
 */
export const PopulatedMixedStatuses = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-001.S4] Populated mixed statuses',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_NUMBER_LANDS, PROPOSED_MECHANISM_FLOW],
      }).client,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'both moves render as ClickableCards with name, mono Code key, and status',
      async () => {
        const cards = await canvas.findAllByTestId(TID.playbookMoveCard);
        await expect(cards).toHaveLength(2);

        await expect(within(cards[0]!).getByText('Number Lands')).toBeInTheDocument();
        await expect(within(cards[0]!).getByText('number-lands').tagName).toBe('CODE');
        await expect(within(cards[0]!).getByText('v1')).toBeInTheDocument();
        await expect(within(cards[0]!).getByTestId(TID.entityStatusBadge)).toHaveTextContent(
          'Approved',
        );
        await expect(
          within(cards[0]!).getAllByTestId(TID.categoryText).length,
        ).toBeGreaterThanOrEqual(1);

        await expect(within(cards[1]!).getByText('Mechanism Flow')).toBeInTheDocument();
        await expect(within(cards[1]!).getByText('mechanism-flow').tagName).toBe('CODE');
        await expect(within(cards[1]!).getByText('v2')).toBeInTheDocument();
        await expect(within(cards[1]!).getByTestId(TID.entityStatusBadge)).toHaveTextContent(
          'Proposed',
        );
      },
    );

    await step('no slot/beat counts or Inspect buttons appear', async () => {
      await expect(canvas.queryByText(/\d+\s+slots/i)).toBeNull();
      await expect(canvas.queryByText(/\d+\s+beats/i)).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Inspect' })).toBeNull();
    });

    await step('activating a card reports the selected move', async () => {
      const cards = canvas.getAllByTestId(TID.playbookMoveCard);
      const trigger = within(cards[0]!).getByRole(UI.playbookMoveCardLink('Number Lands').role, {
        name: /Number Lands/,
      });
      await userEvent.click(trigger);
      await expect(args.onSelectMove).toHaveBeenCalledWith('move_1');
    });
  },
});

/** [REQ-playbook-ui-001.S5] 12 active moves bound with Show more / Show less without counts. */
export const StressBoundedList = meta.story({
  name: '[REQ-playbook-ui-001.S5] [REQ-playbook-ui-010.S4] Stress bounded list',
  parameters: {
    apiClient: () => createMockApiClient({ playbookListMoves: async () => STRESS_MOVES }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const collapsed = await canvas.findAllByTestId(TID.playbookMoveCard);
    await expect(collapsed.length).toBeLessThan(STRESS_MOVES.length);

    await userEvent.click(
      canvas.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }),
    );
    await expect(canvas.getAllByTestId(TID.playbookMoveCard)).toHaveLength(STRESS_MOVES.length);

    await userEvent.click(
      canvas.getByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
    );
    await expect(canvas.getAllByTestId(TID.playbookMoveCard).length).toBeLessThan(
      STRESS_MOVES.length,
    );
    for (const card of canvas.getAllByTestId(TID.playbookMoveCard)) {
      const style = getComputedStyle(card);
      await expect(style.overflowY === 'auto' || style.overflowY === 'scroll').toBe(false);
    }
  },
});

/** [REQ-playbook-ui-002.S1] [REQ-playbook-ui-002.S3] Test scene need drawer and validation. */
export const SceneNeedModalValidation = meta.story({
  name: '[REQ-playbook-ui-002.S1] [REQ-playbook-ui-002.S3] Test scene need modal validation',
  parameters: {
    apiClient: () =>
      createMockApiClient({ playbookListMoves: async () => [APPROVED_NUMBER_LANDS] }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
    );
    const dialog = await within(document.body).findByRole(UI.sceneNeedModal.role, {
      name: UI.sceneNeedModal.name,
    });
    const intentInput = within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
      name: UI.sceneNeedIntentInput.name,
    });
    await expect(
      within(dialog).getByRole(UI.sceneNeedFeelInput.role, { name: UI.sceneNeedFeelInput.name }),
    ).toHaveValue('impact');

    await userEvent.click(
      within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
        name: UI.sceneNeedSubmitButton.name,
      }),
    );
    await expect(intentInput).toBeInvalid();
  },
});

/** [REQ-playbook-013.S1] [REQ-playbook-ui-002.S4] Pending scene-need locks drawer and shows toast. */
export const ResolvePendingDisabled = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-002.S4] Resolve pending disabled',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_NUMBER_LANDS],
        playbookResolveSceneNeed: () => new Promise<ResolveSceneNeedOutput>(() => {}),
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('open Test scene need and submit a pending request', async () => {
      await userEvent.click(
        await canvas.findByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
      );
      const dialog = await within(document.body).findByRole(UI.sceneNeedModal.role, {
        name: UI.sceneNeedModal.name,
      });
      await userEvent.type(
        within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
          name: UI.sceneNeedIntentInput.name,
        }),
        'Land one defining figure',
      );
      await userEvent.click(
        within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
          name: UI.sceneNeedSubmitButton.name,
        }),
      );
    });

    await step('dialog controls lock and pending toast is visible', async () => {
      const dialog = within(document.body).getByRole(UI.sceneNeedModal.role, {
        name: UI.sceneNeedModal.name,
      });
      await expect(
        within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
          name: UI.sceneNeedSubmitButton.name,
        }),
      ).toBeDisabled();
      await expect(
        within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
          name: UI.sceneNeedIntentInput.name,
        }),
      ).toHaveAttribute('readonly');

      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const pendingToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'pending');
      await expect(pendingToast ?? null).not.toBeNull();
    });
  },
});

/**
 * [REQ-playbook-013.S1] [REQ-playbook-ui-002.S1] Pulled scene need closes drawer, toasts
 * `Move matched`, and focuses the `Matched move` banner.
 */
export const ResolvePulledResult = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-002.S1] Resolve pulled result',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_NUMBER_LANDS],
        playbookResolveSceneNeed: async () => PULLED_SCENE_NEED,
      }).client,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('open Test scene need and submit a matching need', async () => {
      await userEvent.click(
        await canvas.findByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
      );
      const dialog = await within(document.body).findByRole(UI.sceneNeedModal.role, {
        name: UI.sceneNeedModal.name,
      });
      await userEvent.type(
        within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
          name: UI.sceneNeedIntentInput.name,
        }),
        'Land one defining figure',
      );
      await userEvent.click(
        within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
          name: UI.sceneNeedSubmitButton.name,
        }),
      );
    });

    await step('modal closes and toast settles to Move matched', async () => {
      await waitFor(() => {
        expect(
          within(document.body).queryByRole(UI.sceneNeedModal.role, {
            name: UI.sceneNeedModal.name,
          }),
        ).toBeNull();
      });
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(await within(status).findByText('Move matched')).toBeInTheDocument();
      const items = within(status).queryAllByTestId(TID.toastItem);
      await expect(
        items.find((item) => item.getAttribute('data-status') === 'pending') ?? null,
      ).toBeNull();
      await expect(
        items.find((item) => item.getAttribute('data-status') === 'error') ?? null,
      ).toBeNull();
    });

    await step(
      'Matched move banner names the move, version, and variant and Open move opens it',
      async () => {
        const banner = await canvas.findByRole(UI.sceneNeedMatchBanner.role, {
          name: UI.sceneNeedMatchBanner.name,
        });
        await expect(banner).toHaveTextContent('Number Lands');
        await expect(banner).toHaveTextContent('v1');
        await expect(within(banner).getByText('default').tagName).toBe('CODE');

        const openMove = within(banner).getByRole(UI.openMatchedMoveButton.role, {
          name: UI.openMatchedMoveButton.name,
        });
        await userEvent.click(openMove);
        await expect(args.onSelectMove).toHaveBeenCalledWith('move_1');
      },
    );
  },
});

/**
 * [REQ-playbook-013.S1] [REQ-playbook-ui-002.S2] Unmatched scene need closes drawer, toasts
 * `Move created`, and opens the newly created move.
 */
export const ResolveCreatedResult = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-002.S2] Resolve created result',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [],
        playbookResolveSceneNeed: async () => CREATED_SCENE_NEED,
      }).client,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('open Test scene need and submit an unmatched need', async () => {
      await userEvent.click(
        await canvas.findByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
      );
      const dialog = await within(document.body).findByRole(UI.sceneNeedModal.role, {
        name: UI.sceneNeedModal.name,
      });
      await userEvent.type(
        within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
          name: UI.sceneNeedIntentInput.name,
        }),
        'Cash flows through subsidiaries',
      );
      await userEvent.click(
        within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
          name: UI.sceneNeedSubmitButton.name,
        }),
      );
    });

    await step(
      'modal closes, Move created toast settles, and onSelectMove opens the new move',
      async () => {
        await waitFor(() => {
          expect(
            within(document.body).queryByRole(UI.sceneNeedModal.role, {
              name: UI.sceneNeedModal.name,
            }),
          ).toBeNull();
        });
        const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
        await expect(await within(status).findByText('Move created')).toBeInTheDocument();
        await expect(args.onSelectMove).toHaveBeenCalledWith('move_new');
      },
    );
  },
});

/**
 * [REQ-playbook-013.S1] [REQ-playbook-ui-002.S5] Refused scene need keeps drawer open with draft
 * intact, shows persistent error in ToastSlot, and never escapes as an unhandled rejection.
 */
export const ResolveErrorToast = meta.story({
  name: '[REQ-playbook-013.S1] [REQ-playbook-ui-002.S5] Resolve error toast',
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_NUMBER_LANDS],
        playbookResolveSceneNeed: async () => {
          throw new Error('Service unavailable');
        },
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const escapedRejections: unknown[] = [];
    const recordEscape = (event: PromiseRejectionEvent) => {
      escapedRejections.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', recordEscape);

    try {
      await step('open Test scene need, keep editing on dirty Escape, then submit', async () => {
        await userEvent.click(
          await canvas.findByRole(UI.testSceneNeedButton.role, {
            name: UI.testSceneNeedButton.name,
          }),
        );
        const dialog = await within(document.body).findByRole(UI.sceneNeedModal.role, {
          name: UI.sceneNeedModal.name,
        });
        const intentInput = within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
          name: UI.sceneNeedIntentInput.name,
        });
        await userEvent.type(intentInput, 'Land one defining figure');
        await userEvent.keyboard('{Escape}');
        await userEvent.click(
          await within(dialog).findByRole(UI.keepEditingButton.role, {
            name: UI.keepEditingButton.name,
          }),
        );
        await expect(intentInput).toHaveValue('Land one defining figure');
        await userEvent.click(
          within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
            name: UI.sceneNeedSubmitButton.name,
          }),
        );
      });

      await step(
        'modal stays open with draft intact and ToastSlot displays the error',
        async () => {
          const dialog = within(document.body).getByRole(UI.sceneNeedModal.role, {
            name: UI.sceneNeedModal.name,
          });
          await expect(await within(dialog).findByText(/Service unavailable/)).toBeInTheDocument();
          await expect(
            within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
              name: UI.sceneNeedIntentInput.name,
            }),
          ).toHaveValue('Land one defining figure');
          await expect(
            canvas.queryByRole(UI.sceneNeedMatchBanner.role, {
              name: UI.sceneNeedMatchBanner.name,
            }),
          ).toBeNull();
        },
      );

      await step('the refusal never escapes as an unhandled rejection', async () => {
        for (let turn = 0; turn < 5; turn += 1) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await expect(escapedRejections.map((reason) => String(reason))).toEqual([]);
      });
    } finally {
      window.removeEventListener('unhandledrejection', recordEscape);
    }
  },
});
