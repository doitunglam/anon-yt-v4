import { expect, fireEvent, fn, screen, userEvent, within } from 'storybook/test';
import type { MoveCard, MoveVersionDetail, ResolveSceneNeedOutput } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultMoveCard,
  makeDefaultMoveVersionDetail,
} from '../../../../test/mock-api';
import { PlaybookListPage } from './PlaybookListPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-playbook-013: one story per library-page state
 * (loading, empty, failed, populated, and every scene-need outcome), each with a `play`
 * interaction test that runs headless through the Storybook Vitest addon.
 *
 * The page reads `playbook.listMoves` and submits `playbook.resolveSceneNeed`; each story answers
 * those two calls with the state it is about (a pending promise, a rejection, an empty list, or a
 * pulled / created / refused outcome), so the rendered state comes from the page's own query and
 * mutation rather than from a stubbed-away component.
 */

/** An approved `magnitude` move card: `v1`, a required `figure` slot. */
const APPROVED_CARD: MoveCard = makeDefaultMoveCard({
  moveId: 'move_1',
  versionId: 'mv_1',
  key: 'number-lands',
  name: 'Number Lands',
  versionNumber: 1,
  status: 'approved',
  buildStatus: 'ready',
  evidenceTypes: ['magnitude'],
});

/** A proposed `mechanism` move card: `v2`, still under review. */
const PROPOSED_CARD: MoveCard = makeDefaultMoveCard({
  moveId: 'move_2',
  versionId: 'mv_2',
  key: 'mechanism-flow',
  name: 'Mechanism Flow',
  versionNumber: 2,
  status: 'proposed',
  buildStatus: 'ready',
  intent: 'Trace how value moves between parties.',
  evidenceTypes: ['mechanism'],
});

const meta = preview.meta({
  title: 'Features/PlaybookListPage',
  component: PlaybookListPage,
  args: { onSelectMove: fn() },
});

/** [REQ-playbook-013.S1] The move list is still in flight: loading copy, form already usable. */
export const Loading = meta.story({
  name: '[REQ-playbook-013.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ playbookListMoves: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading playbook moves…')).toBeInTheDocument();
    await expect(canvas.queryByText(/No moves yet/i)).toBeNull();
    await expect(canvas.getByRole('button', { name: 'Resolve Scene Need' })).toBeEnabled();
  },
});

/** [REQ-playbook-013.S2] No active moves: the empty copy points at the scene-need form. */
export const Empty = meta.story({
  name: '[REQ-playbook-013.S2] Empty',
  parameters: { apiClient: () => createMockApiClient().client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByText(
        'No moves yet. Resolve a scene need above to create your first move.',
      ),
    ).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Resolve Scene Need' })).toBeEnabled();
    await expect(canvas.queryByRole('article')).toBeNull();
  },
});

/** [REQ-playbook-013.S1] The list query failed: the error copy replaces the cards. */
export const LoadError = meta.story({
  name: '[REQ-playbook-013.S1] Load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: () => Promise.reject(new Error('API is unreachable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText('Failed to load playbook moves.')).toBeInTheDocument();
    await expect(canvas.queryByRole('article')).toBeNull();
    await expect(canvas.queryByText(/No moves yet/i)).toBeNull();
  },
});

/**
 * [REQ-playbook-013.S1] One approved and one proposed card: each renders its version, status and
 * evidence badge, its slot/beat count, and Inspect reports that move.
 */
export const PopulatedMixedStatuses = meta.story({
  name: '[REQ-playbook-013.S1] Populated mixed statuses',
  parameters: {
    apiClient: () =>
      createMockApiClient({ playbookListMoves: async () => [APPROVED_CARD, PROPOSED_CARD] }).client,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('both moves render with name and key', async () => {
      await expect(await canvas.findByText('Number Lands')).toBeInTheDocument();
      await expect(canvas.getByText('Mechanism Flow')).toBeInTheDocument();
      await expect(canvas.getByText('number-lands')).toBeInTheDocument();
      await expect(canvas.getByText('mechanism-flow')).toBeInTheDocument();
    });

    await step('each card shows its own version and status badge', async () => {
      await expect(canvas.getByText('v1')).toBeInTheDocument();
      await expect(canvas.getByText('v2')).toBeInTheDocument();
      await expect(canvas.getByText('Approved')).toBeInTheDocument();
      await expect(canvas.getByText('Proposed')).toBeInTheDocument();
    });

    await step('the evidence badges and slot/beat counts come from the cards', async () => {
      await expect(canvas.getByText('magnitude')).toBeInTheDocument();
      await expect(canvas.getByText('mechanism')).toBeInTheDocument();
      await expect(canvas.getAllByText('2 slots · 2 beats')).toHaveLength(2);
    });

    await step('Inspect reports the move the owner picked', async () => {
      await userEvent.click(canvas.getAllByRole('button', { name: 'Inspect' })[0]!);
      await expect(args.onSelectMove).toHaveBeenCalledWith('move_1');
    });
  },
});

/**
 * [REQ-playbook-013.S1] A scene need held at the server: the submit button is disabled while
 * `Resolving…` shows and the pending toast is already up.
 */
export const ResolvePendingDisabled = meta.story({
  name: '[REQ-playbook-013.S1] Resolve pending disabled',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_CARD],
        playbookResolveSceneNeed: () => new Promise<ResolveSceneNeedOutput>(() => {}),
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner submits a scene need that stays pending', async () => {
      fireEvent.change(await canvas.findByLabelText('Intent'), {
        target: { value: 'Land one defining figure' },
      });
      fireEvent.change(canvas.getByLabelText('Feel'), { target: { value: 'impact' } });
      fireEvent.click(canvas.getByRole('button', { name: 'Resolve Scene Need' }));
    });

    await step('the submit button is disabled and reads Resolving…', async () => {
      await expect(await canvas.findByRole('button', { name: 'Resolving…' })).toBeDisabled();
      await expect(canvas.queryByRole('button', { name: 'Resolve Scene Need' })).toBeNull();
    });

    await step('the pending toast is visible while the call is in flight', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(within(status).getByText('Resolving scene need…')).toBeInTheDocument();
      const pendingToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'pending');
      await expect(pendingToast ?? null).not.toBeNull();
    });
  },
});

/** A resolved scene need that pulled the shared `Number Lands` card. */
const PULLED: ResolveSceneNeedOutput = {
  outcome: 'pulled',
  matchedMove: APPROVED_CARD,
  matchedVersionId: 'mv_1',
  suggestedVariant: 'default',
  candidates: [APPROVED_CARD],
};

/**
 * [REQ-playbook-013.S1] The scene need matched a stored move: the success toast settles, the
 * pulled banner names the move, version and variant, and Open Move reports it.
 */
export const ResolvePulledResult = meta.story({
  name: '[REQ-playbook-013.S1] Resolve pulled result',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_CARD],
        playbookResolveSceneNeed: async () => PULLED,
      }).client,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner submits a scene need that pulls a move', async () => {
      fireEvent.change(await canvas.findByLabelText('Intent'), {
        target: { value: 'Land one defining figure' },
      });
      fireEvent.change(canvas.getByLabelText('Feel'), { target: { value: 'impact' } });
      fireEvent.click(canvas.getByRole('button', { name: 'Resolve Scene Need' }));
    });

    await step('the toast settles to the resolved success message', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(await within(status).findByText('Scene need resolved')).toBeInTheDocument();
      const items = within(status).queryAllByTestId(TID.toastItem);
      await expect(
        items.find((item) => item.getAttribute('data-status') === 'pending') ?? null,
      ).toBeNull();
      await expect(
        items.find((item) => item.getAttribute('data-status') === 'error') ?? null,
      ).toBeNull();
    });

    await step('the pulled banner names the move, version and variant', async () => {
      const needPanel = canvas.getByRole('region', { name: 'Test Scene Need' });
      await expect(needPanel).toHaveTextContent('Pulled: Number Lands (v1, variant: default)');
    });

    await step('Open Move reports the pulled move', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Open Move' }));
      await expect(args.onSelectMove).toHaveBeenCalledWith('move_1');
    });
  },
});

/** The `v1` a created scene-need move starts on: `proposed` + `building` on its own run. */
const CREATED_VERSION: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_new',
  moveId: 'move_new',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'building',
  intent: 'Trace how cash moves through subsidiaries.',
  evidenceTypes: ['mechanism'],
  sample: null,
  reviewRun: null,
  activeRunId: 'run_pb_new',
});

/** A resolved scene need that created a general move and started its build. */
const CREATED: ResolveSceneNeedOutput = {
  outcome: 'created',
  runId: 'run_pb_new',
  move: {
    id: 'move_new',
    key: 'cash-flow-trace',
    name: 'Cash Flow Trace',
    activeVersionId: 'mv_new',
    versions: [CREATED_VERSION],
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-11-30T10:00:00Z',
  },
  version: CREATED_VERSION,
};

/**
 * [REQ-playbook-013.S1] Nothing matched: the created banner names the new move and says its build
 * started, and Open Move reports it.
 */
export const ResolveCreatedResult = meta.story({
  name: '[REQ-playbook-013.S1] Resolve created result',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [],
        playbookResolveSceneNeed: async () => CREATED,
      }).client,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner submits an unmatched scene need', async () => {
      fireEvent.change(await canvas.findByLabelText('Intent'), {
        target: { value: 'Cash flows through subsidiaries' },
      });
      fireEvent.change(canvas.getByLabelText('Feel'), { target: { value: 'clarity' } });
      fireEvent.change(canvas.getByLabelText('Evidence'), { target: { value: 'mechanism' } });
      fireEvent.click(canvas.getByRole('button', { name: 'Resolve Scene Need' }));
    });

    await step('the toast settles and the created banner says the build started', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(await within(status).findByText('Scene need resolved')).toBeInTheDocument();
      await expect(
        await canvas.findByText(/Cash Flow Trace \(v1\) — build started/),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Created:')).toBeInTheDocument();
    });

    await step('Open Move reports the created move', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Open Move' }));
      await expect(args.onSelectMove).toHaveBeenCalledWith('move_new');
    });
  },
});

/**
 * [REQ-playbook-013.S1] The scene need is refused: the error toast carries the server reason and
 * stays, no result banner renders, and the refusal is fully handled by the page
 * (REQ-playbook-013.N2: the error is surfaced by the toast, never swallowed silently and never
 * left to escape).
 *
 * Interaction-only (`no-visual`): its visual surface is the page plus an error toast, already
 * captured by `PopulatedMixedStatuses` and `Shared/ToastProvider`.
 *
 * The listener records escaped rejections instead of absorbing them: `preventDefault` only keeps
 * one story from failing the whole Storybook run, and the final step asserts the count is zero, so
 * a page that awaits `runWithToast` without a `catch` (it rethrows) fails here.
 */
export const ResolveErrorToast = meta.story({
  name: '[REQ-playbook-013.S1] Resolve error toast',
  tags: ['no-visual'],
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookListMoves: async () => [APPROVED_CARD],
        playbookResolveSceneNeed: async () => {
          throw new Error('BAD_REQUEST: intent must not be empty');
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
      await step('the owner submits a scene need the server refuses', async () => {
        fireEvent.change(await canvas.findByLabelText('Intent'), {
          target: { value: 'Land one defining figure' },
        });
        fireEvent.change(canvas.getByLabelText('Feel'), { target: { value: 'impact' } });
        fireEvent.click(canvas.getByRole('button', { name: 'Resolve Scene Need' }));
      });

      await step('the error toast carries the server reason and stays', async () => {
        const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
        await expect(
          await within(status).findByText(
            'Failed to resolve scene need: BAD_REQUEST: intent must not be empty',
          ),
        ).toBeInTheDocument();
        const items = within(status).queryAllByTestId(TID.toastItem);
        await expect(
          items.find((item) => item.getAttribute('data-status') === 'error') ?? null,
        ).not.toBeNull();
        await expect(
          items.find((item) => item.getAttribute('data-status') === 'pending') ?? null,
        ).toBeNull();
      });

      await step('no pulled or created banner renders and the form is usable again', async () => {
        await expect(canvas.queryByText(/Pulled:/)).toBeNull();
        await expect(canvas.queryByText(/Created:/)).toBeNull();
        await expect(canvas.getByRole('button', { name: 'Resolve Scene Need' })).toBeEnabled();
        await expect(canvas.getByLabelText('Intent')).toHaveValue('Land one defining figure');
      });

      await step('the refusal never escapes as an unhandled rejection', async () => {
        // An escape is reported on a later task than the toast: give the browser those turns
        // before asserting that nothing escaped.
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
