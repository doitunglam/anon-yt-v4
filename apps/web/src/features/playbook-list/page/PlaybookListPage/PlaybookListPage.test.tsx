import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolveSceneNeedOutput } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { createMockApiClient } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import {
  APPROVED_NUMBER_LANDS,
  CREATED_SCENE_NEED,
  NOMINAL_MOVES,
  PROPOSED_MECHANISM_FLOW,
  PULLED_SCENE_NEED,
  STRESS_MOVES,
} from './playbook-list-fixtures';
import { PlaybookListPage } from './PlaybookListPage';

function mountPlaybookList(options: Parameters<typeof createMockApiClient>[0] = {}) {
  const api = createMockApiClient(options);
  const onSelectMove = vi.fn();
  renderWithProviders(<PlaybookListPage onSelectMove={onSelectMove} />, { client: api.client });
  return { ...api, onSelectMove };
}

async function openSceneNeedModal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
  );
  return screen.findByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name });
}

/** `DR2`: below `sm` the editor is a bottom sheet, as tall as its content. */
function expectBottomSheet(dialog: HTMLElement): void {
  const sheet = dialog.closest('[data-size]');
  expect(sheet).toHaveAttribute('data-size', 'auto');
  expect(sheet).toHaveStyle({ '--drawer-align': 'flex-end' });
}

describe('PlaybookListPage', () => {
  it('[REQ-playbook-ui-001.S3] distinguishes loading state from empty state without inline forms', async () => {
    mountPlaybookList({ playbookListMoves: () => new Promise(() => {}) });

    expect(await screen.findByTestId(TID.playbookListLoading)).toBeInTheDocument();
    expect(screen.queryByTestId(TID.playbookEmptyState)).not.toBeInTheDocument();
    expect(screen.queryByText(/No moves yet/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(UI.sceneNeedIntentInput.name)).not.toBeInTheDocument();
    expect(
      screen.getByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name }),
    ).toBeEnabled();
  });

  it('[REQ-playbook-ui-001.S3] renders a specific load error alert with the server reason', async () => {
    mountPlaybookList({
      playbookListMoves: async () => {
        throw new Error('Database unreachable');
      },
    });

    const alert = await screen.findByTestId(TID.playbookListError);
    expect(alert).toHaveRole('alert');
    expect(alert).toHaveTextContent(/Database unreachable/);
    expect(screen.queryByTestId(TID.playbookEmptyState)).not.toBeInTheDocument();
    expect(screen.queryByText(/No moves yet/i)).not.toBeInTheDocument();
  });

  it('[REQ-playbook-013.S2] [REQ-playbook-ui-001.S3] renders concise empty state with Test scene need and no explainer copy', async () => {
    mountPlaybookList({ playbookListMoves: async () => [] });

    const empty = await screen.findByTestId(TID.playbookEmptyState);
    expect(within(empty).getByText('No moves yet', { exact: true })).toBeInTheDocument();
    expect(
      screen.getAllByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name })
        .length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole(UI.sceneNeedModal.role)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(UI.sceneNeedIntentInput.name)).not.toBeInTheDocument();
    expect(screen.queryByText(/Shared library of reusable visual moves/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Resolve a scene need above/i)).not.toBeInTheDocument();
  });

  it('[REQ-playbook-ui-001.S4] renders populated move cards with Studio desk token forms and zero counts', async () => {
    const user = userEvent.setup();
    const { onSelectMove } = mountPlaybookList({
      playbookListMoves: async () => [APPROVED_NUMBER_LANDS, PROPOSED_MECHANISM_FLOW],
    });

    const cards = await screen.findAllByTestId(TID.playbookMoveCard);
    expect(cards).toHaveLength(2);

    const firstCard = cards[0]!;
    expect(within(firstCard).getByText('Number Lands')).toBeInTheDocument();
    expect(within(firstCard).getByText('number-lands').tagName).toBe('CODE');
    expect(within(firstCard).getByText('v1')).toBeInTheDocument();
    expect(within(firstCard).getByTestId(TID.entityStatusBadge)).toHaveTextContent('Approved');
    expect(within(firstCard).getByText(APPROVED_NUMBER_LANDS.intent)).toBeInTheDocument();
    expect(within(firstCard).getAllByTestId(TID.categoryText).length).toBeGreaterThanOrEqual(1);

    const secondCard = cards[1]!;
    expect(within(secondCard).getByText('Mechanism Flow')).toBeInTheDocument();
    expect(within(secondCard).getByText('mechanism-flow').tagName).toBe('CODE');
    expect(within(secondCard).getByText('v2')).toBeInTheDocument();
    expect(within(secondCard).getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');

    // No unrequested slot/beat counts and no separate Inspect button.
    expect(screen.queryByText(/\d+\s+slots/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+\s+beats/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Inspect' })).not.toBeInTheDocument();

    const trigger = within(firstCard).getByRole(UI.playbookMoveCardLink('Number Lands').role, {
      name: /Number Lands/,
    });
    expect(trigger).toHaveAttribute('href', '/playbook/move_1');
    await user.click(trigger);
    expect(onSelectMove).toHaveBeenCalledWith('move_1');
  });

  it('[REQ-playbook-ui-001.S5] bounds a 12-move list with Show more and Show less without counts', async () => {
    const user = userEvent.setup();
    mountPlaybookList({ playbookListMoves: async () => STRESS_MOVES });

    const initialCards = await screen.findAllByTestId(TID.playbookMoveCard);
    expect(initialCards.length).toBeLessThan(STRESS_MOVES.length);
    expect(screen.queryByText('Capital Expenditure Pulse')).not.toBeInTheDocument();

    const showMore = screen.getByRole(UI.showMoreButton.role, {
      name: UI.showMoreButton.name,
    });
    await user.click(showMore);

    expect(screen.getAllByTestId(TID.playbookMoveCard)).toHaveLength(STRESS_MOVES.length);
    expect(screen.getByText('Capital Expenditure Pulse')).toBeInTheDocument();

    const showLess = screen.getByRole(UI.showLessButton.role, {
      name: UI.showLessButton.name,
    });
    await user.click(showLess);

    expect(screen.getAllByTestId(TID.playbookMoveCard).length).toBeLessThan(STRESS_MOVES.length);
  });

  it('[REQ-playbook-013.S1] [REQ-playbook-ui-002.S1] pulled scene need closes modal, toasts Move matched, and focuses Matched move banner', async () => {
    const user = userEvent.setup();
    const { spies, onSelectMove } = mountPlaybookList({
      playbookListMoves: async () => [APPROVED_NUMBER_LANDS],
      playbookResolveSceneNeed: async () => PULLED_SCENE_NEED,
    });

    await screen.findAllByTestId(TID.playbookMoveCard);
    // No inline form in page flow (REQ-playbook-ui-002.N1).
    expect(screen.queryByLabelText(UI.sceneNeedIntentInput.name)).not.toBeInTheDocument();

    const dialog = await openSceneNeedModal(user);
    const intentInput = within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
      name: UI.sceneNeedIntentInput.name,
    });
    const feelInput = within(dialog).getByRole(UI.sceneNeedFeelInput.role, {
      name: UI.sceneNeedFeelInput.name,
    });
    expect(feelInput).toHaveValue('impact');
    expect(
      within(dialog).getByRole(UI.sceneNeedMaterialOption('figure').role, { name: 'figure' }),
    ).toBeChecked();

    await user.type(intentInput, 'Land the quarterly revenue figure on screen');
    await user.click(
      within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
        name: UI.sceneNeedSubmitButton.name,
      }),
    );

    await waitFor(() => {
      expect(spies.playbookResolveSceneNeed).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name }),
      ).not.toBeInTheDocument();
    });

    expect(await screen.findByText('Move matched')).toBeInTheDocument();

    const banner = await screen.findByRole(UI.sceneNeedMatchBanner.role, {
      name: UI.sceneNeedMatchBanner.name,
    });
    expect(banner).toHaveTextContent('Number Lands');
    expect(banner).toHaveTextContent('v1');
    expect(within(banner).getByText('default').tagName).toBe('CODE');

    const openMove = within(banner).getByRole(UI.openMatchedMoveButton.role, {
      name: UI.openMatchedMoveButton.name,
    });
    expect(banner === document.activeElement || banner.contains(document.activeElement)).toBe(true);
    await user.click(openMove);
    expect(onSelectMove).toHaveBeenCalledWith('move_1');
  });

  it('[REQ-playbook-ui-002.S2] created scene need closes modal, toasts Move created, invalidates list, and navigates to created move', async () => {
    const user = userEvent.setup();
    const { spies, onSelectMove } = mountPlaybookList({
      playbookListMoves: async () => [],
      playbookResolveSceneNeed: async () => CREATED_SCENE_NEED,
    });

    await screen.findByTestId(TID.playbookEmptyState);
    const dialog = await openSceneNeedModal(user);

    await user.type(
      within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
        name: UI.sceneNeedIntentInput.name,
      }),
      'Trace cash flow through subsidiaries',
    );
    const feelInput = within(dialog).getByRole(UI.sceneNeedFeelInput.role, {
      name: UI.sceneNeedFeelInput.name,
    });
    await user.clear(feelInput);
    await user.type(feelInput, 'clarity');

    await user.click(
      within(dialog).getByRole(UI.sceneNeedEvidenceSelect.role, {
        name: UI.sceneNeedEvidenceSelect.name,
      }),
    );
    await user.click(await screen.findByRole('option', { name: 'Mechanism' }));

    await user.click(
      within(dialog).getByRole(UI.sceneNeedMaterialOption('figure').role, { name: 'figure' }),
    );
    await user.click(
      within(dialog).getByRole(UI.sceneNeedMaterialOption('series').role, { name: 'series' }),
    );
    await user.click(
      within(dialog).getByRole(UI.sceneNeedMaterialOption('phrase').role, { name: 'phrase' }),
    );

    await user.click(
      within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
        name: UI.sceneNeedSubmitButton.name,
      }),
    );

    await waitFor(() => {
      expect(spies.playbookResolveSceneNeed).toHaveBeenCalledWith({
        intent: 'Trace cash flow through subsidiaries',
        feel: 'clarity',
        evidence: 'mechanism',
        materialKinds: ['series', 'phrase'],
      });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name }),
      ).not.toBeInTheDocument();
    });

    expect(await screen.findByText('Move created')).toBeInTheDocument();
    expect(onSelectMove).toHaveBeenCalledWith('move_new');
    await waitFor(() => {
      expect(spies.playbookListMoves.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('[REQ-playbook-ui-002.S3] validates blank intent, blank feel, and empty material kinds without calling the API', async () => {
    const user = userEvent.setup();
    const { spies } = mountPlaybookList({ playbookListMoves: async () => [] });

    await screen.findByTestId(TID.playbookEmptyState);
    const dialog = await openSceneNeedModal(user);

    const intentInput = within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
      name: UI.sceneNeedIntentInput.name,
    });
    const feelInput = within(dialog).getByRole(UI.sceneNeedFeelInput.role, {
      name: UI.sceneNeedFeelInput.name,
    });

    await user.type(intentInput, '   ');
    await user.clear(feelInput);
    await user.click(
      within(dialog).getByRole(UI.sceneNeedMaterialOption('figure').role, { name: 'figure' }),
    );

    await user.click(
      within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
        name: UI.sceneNeedSubmitButton.name,
      }),
    );

    expect(intentInput).toBeInvalid();
    expect(feelInput).toBeInvalid();
    expect(
      within(dialog).getByRole(UI.sceneNeedMaterialGroup.role, {
        name: UI.sceneNeedMaterialGroup.name,
      }),
    ).toHaveTextContent(/material|select/i);
    expect(spies.playbookResolveSceneNeed).not.toHaveBeenCalled();
  });

  it('[REQ-playbook-ui-002.S4] pending submission locks dialog controls and suppresses double-submit', async () => {
    const user = userEvent.setup();
    let resolveNeed!: (value: ResolveSceneNeedOutput) => void;
    const { spies } = mountPlaybookList({
      playbookListMoves: async () => [APPROVED_NUMBER_LANDS],
      playbookResolveSceneNeed: () =>
        new Promise<ResolveSceneNeedOutput>((resolve) => {
          resolveNeed = resolve;
        }),
    });

    await screen.findAllByTestId(TID.playbookMoveCard);
    const dialog = await openSceneNeedModal(user);

    const intentInput = within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
      name: UI.sceneNeedIntentInput.name,
    });
    const feelInput = within(dialog).getByRole(UI.sceneNeedFeelInput.role, {
      name: UI.sceneNeedFeelInput.name,
    });
    const submitButton = within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
      name: UI.sceneNeedSubmitButton.name,
    });

    await user.type(intentInput, 'Land one defining figure');
    await user.click(submitButton);

    expect(spies.playbookResolveSceneNeed).toHaveBeenCalledTimes(1);
    expect(submitButton).toBeDisabled();
    expect(intentInput).toHaveAttribute('readonly');
    expect(feelInput).toHaveAttribute('readonly');

    await user.click(submitButton);
    expect(spies.playbookResolveSceneNeed).toHaveBeenCalledTimes(1);

    const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
    const pendingToast = within(status)
      .queryAllByTestId(TID.toastItem)
      .find((item) => item.getAttribute('data-status') === 'pending');
    expect(pendingToast ?? null).not.toBeNull();

    resolveNeed(PULLED_SCENE_NEED);
    await waitFor(() => {
      expect(
        screen.queryByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name }),
      ).not.toBeInTheDocument();
    });
  });

  it('[REQ-playbook-013.S1] [REQ-playbook-ui-002.S5] dirty close cancel and server refusal keep the draft intact and never escape as an unhandled rejection', async () => {
    const user = userEvent.setup();
    const escapedRejections: unknown[] = [];
    const recordEscape = (reason: unknown) => {
      escapedRejections.push(reason);
    };
    process.on('unhandledRejection', recordEscape);

    try {
      const { spies } = mountPlaybookList({
        playbookListMoves: async () => [],
        playbookResolveSceneNeed: async () => {
          throw new Error('Service unavailable');
        },
      });

      await screen.findByTestId(TID.playbookEmptyState);
      const dialog = await openSceneNeedModal(user);

      const intentInput = within(dialog).getByRole(UI.sceneNeedIntentInput.role, {
        name: UI.sceneNeedIntentInput.name,
      });
      await user.type(intentInput, 'Land one defining figure');

      // Pressing Escape on a dirty draft confirms in place instead of silently discarding.
      await user.keyboard('{Escape}');
      expect(
        await within(dialog).findByRole(UI.discardChangesButton.role, {
          name: UI.discardChangesButton.name,
        }),
      ).toBeInTheDocument();
      await user.click(
        within(dialog).getByRole(UI.keepEditingButton.role, {
          name: UI.keepEditingButton.name,
        }),
      );
      expect(intentInput).toHaveValue('Land one defining figure');

      await user.click(
        within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
          name: UI.sceneNeedSubmitButton.name,
        }),
      );

      await waitFor(() => {
        expect(spies.playbookResolveSceneNeed).toHaveBeenCalledTimes(1);
      });
      expect(await within(dialog).findByText(/Service unavailable/)).toBeInTheDocument();
      expect(intentInput).toHaveValue('Land one defining figure');
      expect(
        screen.queryByRole(UI.sceneNeedMatchBanner.role, { name: UI.sceneNeedMatchBanner.name }),
      ).not.toBeInTheDocument();

      for (let turn = 0; turn < 5; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(escapedRejections.map(String)).toEqual([]);
    } finally {
      process.off('unhandledRejection', recordEscape);
    }
  });

  it('[REQ-playbook-ui-009.S1] [REQ-playbook-ui-009.S2] About scene need opens only on activation and returns focus on Escape', async () => {
    const user = userEvent.setup();
    mountPlaybookList({ playbookListMoves: async () => NOMINAL_MOVES });

    await screen.findAllByTestId(TID.playbookMoveCard);
    expect(screen.queryByText(/Shared library of reusable visual moves/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Match a scene need against active playbook/i),
    ).not.toBeInTheDocument();

    const trigger = screen.getByRole(UI.playbookInfo('scene need').role, {
      name: UI.playbookInfo('scene need').name,
    });
    await user.hover(trigger);
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();

    await user.click(trigger);
    expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it('[REQ-playbook-ui-010.S3] populated library renders no row action menus, reorder grips, or review switches', async () => {
    mountPlaybookList({ playbookListMoves: async () => NOMINAL_MOVES });

    const cards = await screen.findAllByTestId(TID.playbookMoveCard);
    expect(cards).toHaveLength(NOMINAL_MOVES.length);
    for (const card of cards) {
      expect(within(card).queryByRole('menuitem')).not.toBeInTheDocument();
      expect(within(card).queryByRole('switch')).not.toBeInTheDocument();
      expect(within(card).queryByRole('button', { name: /^Reorder / })).not.toBeInTheDocument();
      expect(
        within(card).queryByRole('button', { name: /^Move (up|down)/ }),
      ).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('[REQ-playbook-ui-007.S4] Test scene need drawer is a bottom sheet on mobile', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: /max-width/.test(query),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );
    const user = userEvent.setup();
    mountPlaybookList({ playbookListMoves: async () => NOMINAL_MOVES });

    const dialog = await openSceneNeedModal(user);
    expectBottomSheet(dialog);
    expect(
      within(dialog).getByRole(UI.sceneNeedSubmitButton.role, {
        name: UI.sceneNeedSubmitButton.name,
      }),
    ).toBeVisible();
  });

  it('[REQ-playbook-ui-008.S2] long move card names truncate with ellipsis instead of wrapping', async () => {
    mountPlaybookList({ playbookListMoves: async () => STRESS_MOVES });

    const cards = await screen.findAllByTestId(TID.playbookMoveCard);
    const longMove = STRESS_MOVES[0]!;
    const longCard = cards.find((card) => card.textContent?.includes(longMove.name))!;
    expect(within(longCard).getByText(longMove.name)).toHaveAttribute('data-truncate', 'end');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
