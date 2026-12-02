import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  LEAN_DESCRIPTION_ERROR,
  type ChannelDetail,
  type FieldDefinition,
  type OutputType,
} from '@aio/contract';
import preview from '../../../.storybook/preview';
import { TID, UI } from '../../shared/ui/test-ids';
import {
  createFakeChannelServer,
  FakeApiError,
  type FakeChannelServer,
} from '../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelDetailPage } from './ChannelDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-014/015/018/019/022/023: one story per
 * detail-page state, each with a `play` interaction test.
 *
 * States that only exist after a click or a server change (`Add output` open, a dirty draft, a
 * conflict toast, the delete confirmation, a held write, Full vibe) render through a mount driver:
 * the story's `render` mounts the page and drives the one interaction that produces the state, so
 * the visual layer captures the state a person sees and the `play` function asserts on it.
 *
 * Every story runs against the stateful fake channels server
 * (`src/test/fake-channel-server.ts`), which applies the API's own transitions (compare-and-set
 * plans and definitions, merged values, `NOT_FOUND` after delete).
 */

/** The 14 finance preset outputs, with the approvers the API seeds. */
const FINANCE_OUTPUTS: ReadonlyArray<{
  name: string;
  kind: OutputType['kind'];
  step: OutputType['step'];
  approver: OutputType['approver'];
}> = [
  { name: 'Series plan', kind: 'series-plan', step: 'topic', approver: 'owner' },
  { name: 'Research', kind: 'fact-sheet', step: 'investigation', approver: 'owner' },
  { name: 'Clippings', kind: 'clippings', step: 'investigation', approver: 'agent' },
  { name: 'Script', kind: 'script', step: 'script', approver: 'owner' },
  { name: 'Disclaimer', kind: 'document', step: 'script', approver: 'agent' },
  { name: 'Voice-over', kind: 'voice-over', step: 'script', approver: 'agent' },
  { name: 'Shot list', kind: 'shot-list', step: 'script', approver: 'agent' },
  { name: 'Moves', kind: 'moves', step: 'material', approver: 'owner' },
  { name: 'Cut renders', kind: 'cut-renders', step: 'material', approver: 'agent' },
  { name: 'Video', kind: 'video', step: 'assembly', approver: 'owner' },
  { name: 'Package', kind: 'package', step: 'assembly', approver: 'agent' },
  { name: 'Thumbnail A', kind: 'thumbnail', step: 'assembly', approver: 'agent' },
  { name: 'Thumbnail B', kind: 'thumbnail', step: 'assembly', approver: 'agent' },
  { name: 'Shorts', kind: 'shorts', step: 'assembly', approver: 'agent' },
];

function financeOutputs(approver?: OutputType['approver']): OutputType[] {
  return FINANCE_OUTPUTS.map((spec, index) => ({
    id: `out_${index + 1}`,
    name: spec.name,
    kind: spec.kind,
    step: spec.step,
    brief: '',
    checklist: [],
    partChecklist: [],
    approver: approver ?? spec.approver,
    settings: {},
  }));
}

/** A finance channel: 14 preset outputs, a valid plan, five owner gates, idle. */
function financeChannel(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    id: 'ch_1',
    name: 'Anon Analyst',
    description: 'Plain-English breakdowns of public filings.',
    outputPlan: { salvage: 'ai', types: financeOutputs() },
    planValidation: { valid: true, refusal: null, problems: [] },
    activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
    ...overrides,
  });
}

function channelField(
  key: string,
  label: string,
  overrides: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    key,
    label,
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: '',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

/**
 * One fake server per story mount. `parameters.apiClient` builds it when the page mounts; `server()`
 * reads it back in the mount driver and in `play`, and `settled()` waits for the mount driver, so a
 * `play` function never races the driver that produced the story's state. `createFakeChannelServer`
 * builds spies with `vi.fn`, which `.storybook/main.ts` aliases to `storybook/test`'s `fn`.
 */
function storyServer(make: () => FakeChannelServer) {
  const holder: { current: FakeChannelServer | null; done: Promise<void> } = {
    current: null,
    done: Promise.resolve(),
  };
  return {
    parameters: {
      apiClient: () => {
        holder.current = make();
        return holder.current.client;
      },
    },
    server: (): FakeChannelServer => {
      if (!holder.current) throw new Error('The story server was not mounted.');
      return holder.current;
    },
    /** Runs the mount driver for this mount and remembers its completion. */
    drive: (run: (server: FakeChannelServer) => Promise<void>): void => {
      holder.done = run(holder.current!);
      void holder.done;
    },
    /** Settles after the mount driver finished bringing the story to its state. */
    settled: (): Promise<void> => holder.done,
  };
}

/**
 * Runs one mount driver before the browser paints, so the visual layer captures the state the story
 * is named after even when that state only exists because of an owner action.
 */
function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children}</>;
}

/** A `render` that mounts the page through one mount driver of the story's fake server. */
function driven(
  server: ReturnType<typeof storyServer>,
  run: (api: FakeChannelServer) => Promise<void>,
) {
  return () => (
    <Mounted drive={() => server.drive(run)}>
      <ChannelDetailPage channelId="ch_1" />
    </Mounted>
  );
}

const meta = preview.meta({
  title: 'Features/ChannelDetailPage',
  component: ChannelDetailPage,
  args: { channelId: 'ch_1' },
});

/** A query scope: the story canvas, a modal dialog, or `screen` for portalled layers. */
type Scope = Pick<
  typeof screen,
  | 'getByRole'
  | 'findByRole'
  | 'queryByRole'
  | 'getAllByRole'
  | 'getByTestId'
  | 'getAllByTestId'
  | 'queryAllByTestId'
>;

/** Registry locators (`specs/changes/channel/ui-ids.md`, `shared/ui/test-ids.ts`). */
const byId = (scope: Scope, id: { role: string; name: string | RegExp }) =>
  scope.getByRole(id.role, { name: id.name });
const findById = (scope: Scope, id: { role: string; name: string | RegExp }) =>
  scope.findByRole(id.role, { name: id.name });
const queryById = (scope: Scope, id: { role: string; name: string | RegExp }) =>
  scope.queryByRole(id.role, { name: id.name });

const toastRegion = () => byId(screen, UI.toastRegion);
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
const addOutputModal = () => byId(screen, UI.addOutputModal);
const findAddOutputModal = () => findById(screen, UI.addOutputModal);
const customFieldsModal = () => byId(screen, UI.customFieldsModal);
const findCustomFieldsModal = () => findById(screen, UI.customFieldsModal);

/** [REQ-channel-014.S1] The channel read is still in flight: the page shows its loading card. */
export const Loading = meta.story({
  name: '[REQ-channel-014.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ channelsGet: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading channel…')).toBeInTheDocument();
    await expect(queryById(canvas, UI.saveDescriptionButton)).toBeNull();
    await expect(canvas.queryByText('Nothing in production')).toBeNull();
  },
});

/** [REQ-channel-019.S8] The channel no longer exists: no editor, no Save button. */
export const NotFound = meta.story({
  name: '[REQ-channel-019.S8] Not found',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsGet: () => Promise.reject(new FakeApiError('NOT_FOUND', 'Channel not found: ch_1')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText('Channel not found')).toBeInTheDocument();
    await expect(queryById(canvas, UI.saveDescriptionButton)).toBeNull();
    await expect(queryById(screen, UI.saveFieldsButton)).toBeNull();
    await expect(queryById(canvas, UI.channelDetailDescriptionInput)).toBeNull();
  },
});

/** [REQ-channel-014.S1] The channel read failed for another reason: the error alert carries it. */
export const LoadError = meta.story({
  name: '[REQ-channel-014.S1] Load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsGet: () => Promise.reject(new Error('API is unreachable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByText('Failed to load channel: API is unreachable'),
    ).toBeInTheDocument();
    await expect(canvas.queryByText('Channel not found')).toBeNull();
    await expect(queryById(canvas, UI.saveDescriptionButton)).toBeNull();
  },
});

/** [REQ-channel-014.S1][REQ-channel-014.S3] The five layered cards of a default finance channel. */
const defaultServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const PopulatedFinanceDefault = meta.story({
  name: '[REQ-channel-014.S1][REQ-channel-014.S3] Populated finance default',
  parameters: defaultServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'the header, Outputs, Custom Fields and Description cards render without idle activity',
      async () => {
        await expect(await canvas.findByRole('heading', { level: 1 })).toHaveTextContent(
          'Anon Analyst',
        );
        await expect(canvas.queryByTestId(TID.activityZone)).toBeNull();
        await expect(canvas.queryByText('Nothing in production')).toBeNull();
        await expect(byId(canvas, UI.editChannelButton)).toBeInTheDocument();
        await expect(byId(canvas, UI.outputPlanSectionHeading)).toBeInTheDocument();
        await expect(byId(canvas, UI.customFieldsSectionHeading)).toBeInTheDocument();
        await expect(byId(canvas, UI.descriptionSectionHeading)).toBeInTheDocument();
        await expect(canvas.getByText('English · 14 outputs')).toBeInTheDocument();
        await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
      },
    );

    await step('all 14 outputs are listed in the five steps', async () => {
      await expect(canvas.getAllByRole('listitem')).toHaveLength(14);
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('topic'))).toHaveTextContent(
        'Owner',
      );
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('assembly'))).toHaveTextContent(
        'Owner',
      );
      await expect(canvas.queryByText('Full vibe')).toBeNull();
    });

    await step('N1: the Channel tab offers no AI filled-by option', async () => {
      await userEvent.click(byId(canvas, UI.editCustomFieldsButton));
      const modal = await findCustomFieldsModal();
      const filledBy = byId(within(modal), UI.fieldFilledBySelect) as HTMLSelectElement;
      await expect(filledBy).toHaveValue('owner');
      await expect(within(filledBy).queryByRole('option', { name: 'AI' })).toBeNull();
      await expect(within(filledBy).getAllByRole('option')).toHaveLength(1);
    });
  },
});

/** [REQ-channel-014.S1] A plan the API refused: the problem is a destructive badge. */
export const InvalidPlanWithProblems = meta.story({
  name: '[REQ-channel-014.S1] Invalid plan with problems',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        outputPlan: {
          salvage: 'ai',
          types: financeOutputs().filter((type) => type.kind !== 'fact-sheet'),
        },
        planValidation: {
          valid: false,
          refusal: 'Script needs Fact sheet',
          problems: [
            { code: 'missing-needs', typeId: 'out_4', message: 'Script needs Fact sheet' },
          ],
        },
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header shows Setup and problem badge names the reason', async () => {
      const badge = await canvas.findByTestId(TID.entityStatusBadge);
      await expect(badge).toHaveTextContent('Setup');
      await expect(canvas.queryByText('Ready')).toBeNull();
    });

    await step('the problem badge is destructive, 13 outputs', async () => {
      const problemBadges = canvas
        .getAllByTestId(TID.planProblemBadge)
        .filter((el) => el.textContent === 'Script needs Fact sheet');
      await expect(problemBadges).toHaveLength(1);
      await expect(problemBadges[0]).toHaveAttribute('data-status', 'failed');
      await expect(canvas.getByText('English · 13 outputs')).toBeInTheDocument();
      await expect(canvas.getAllByRole('listitem')).toHaveLength(13);
    });
  },
});

/** [REQ-channel-014.S2] Toggling the last Owner step activates Full vibe. */
const fullVibeServer = storyServer(() =>
  createFakeChannelServer([
    financeChannel({
      outputPlan: {
        salvage: 'ai',
        types: financeOutputs('agent').map((type) =>
          type.step === 'script' ? { ...type, approver: 'owner' as const } : type,
        ),
      },
    }),
  ]),
);

export const FullVibeMode = meta.story({
  name: '[REQ-channel-014.S2] Full vibe mode',
  parameters: fullVibeServer.parameters,
  render: driven(fullVibeServer, async () => {
    await userEvent.click(await findById(screen, UI.toggleStepReviewButtonMatch('script')));
    await waitFor(() => expect(screen.getByText('Full vibe')).toBeInTheDocument());
  }),
  play: async ({ canvasElement, step }) => {
    await fullVibeServer.settled();
    const canvas = within(canvasElement);

    await step('the script step is Auto and every output in it is Agent', async () => {
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent(
        'Auto',
      );
      const scriptStep = canvas.getByTestId(TID.stepTimelineItem('script'));
      await expect(within(scriptStep).queryByText('You')).toBeNull();
      await expect(within(scriptStep).getAllByText('Agent')).toHaveLength(4);
    });

    await step('all five steps are Auto and the Full vibe badge is shown', async () => {
      await expect(canvas.getByText('Full vibe')).toBeInTheDocument();
      for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
        await expect(byId(canvas, UI.toggleStepReviewButtonMatch(step))).toHaveTextContent('Auto');
      }
      await expect(fullVibeServer.server().current('ch_1')?.reviewMap.fullVibe).toBe(true);
    });
  },
});

/** [REQ-channel-014.S1] The channel is producing: the Now card carries the counts. */
export const ProducingActivity = meta.story({
  name: '[REQ-channel-014.S1] Producing activity',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: true, activeItemsCount: 3, waitingCount: 1 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByTestId(TID.activityZone)).toBeInTheDocument();
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Needs you');
    await expect(canvas.queryByText('Nothing in production')).toBeNull();
  },
});

/** [REQ-channel-014.S1] The add-output panel is open on a fixed-step kind. */
const addOutputServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const AddOutputPanelOpen = meta.story({
  name: '[REQ-channel-014.S1] Add output panel open',
  parameters: addOutputServer.parameters,
  render: driven(addOutputServer, async () => {
    await userEvent.click(await findById(screen, UI.addOutputButton));
    const modal = await findAddOutputModal();
    await findById(within(modal), UI.outputNameInput);
    await userEvent.selectOptions(byId(within(modal), UI.outputKindSelect), 'series-plan');
    await waitFor(() => expect(byId(within(modal), UI.outputStepSelect)).toBeDisabled());
  }),
  play: async ({ step }) => {
    await addOutputServer.settled();
    const modal = within(addOutputModal());

    await step('the panel shows name, kind, step, approver and brief fields', async () => {
      await expect(await findById(modal, UI.outputNameInput)).toBeInTheDocument();
      await expect(byId(modal, UI.outputKindSelect)).toHaveValue('series-plan');
      await expect(byId(modal, UI.outputApproverSelect)).toHaveValue('agent');
      await expect(byId(modal, UI.outputBriefInput)).toHaveValue('');
      await expect(byId(modal, UI.saveNewOutputButton)).toBeDisabled();
      await expect(byId(modal, UI.addOutputCloseButton)).toBeInTheDocument();
    });

    await step('a fixed-step kind locks the step select to that step', async () => {
      const stepSelect = byId(modal, UI.outputStepSelect) as HTMLSelectElement;
      await expect(stepSelect).toBeDisabled();
      await expect(stepSelect).toHaveValue('topic');
    });
  },
});

/** [REQ-channel-014.S3] Active and soft-removed channel fields, and the AI rule per tab. */
export const CustomFieldsWithRemoved = meta.story({
  name: '[REQ-channel-014.S3] Custom fields with removed',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        fieldDefinitions: [
          channelField('tagline', 'Tagline'),
          channelField('old-note', 'Old note', { removed: true }),
        ],
        channelFieldValues: { tagline: 'Follow the money' },
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the active field and the removed-fields section are both listed', async () => {
      await expect((await canvas.findAllByText('Tagline')).length).toBeGreaterThan(0);
      await expect(canvas.getByText('Channel: 1')).toBeInTheDocument();
      await expect(canvas.getByText('Series: 0')).toBeInTheDocument();
      await expect(canvas.getByText('Episode: 0')).toBeInTheDocument();
      await userEvent.click(byId(canvas, UI.editCustomFieldsButton));
      const modal = within(await findCustomFieldsModal());
      await expect(
        modal.getByRole('heading', { name: 'Removed fields', level: 3 }),
      ).toBeInTheDocument();
      await expect(byId(modal, UI.restoreFieldButton)).toBeInTheDocument();
      await expect(modal.getAllByText('Old note')).toHaveLength(1);
    });

    await step('N1: the Channel tab offers no AI filled-by option', async () => {
      const modal = within(customFieldsModal());
      await expect(byId(modal, UI.customFieldLevelTab('Channel'))).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const channelFilledBy = byId(modal, UI.fieldFilledBySelect) as HTMLSelectElement;
      await expect(within(channelFilledBy).queryByRole('option', { name: 'AI' })).toBeNull();
      await expect(within(channelFilledBy).getAllByRole('option')).toHaveLength(1);
    });
  },
});

/**
 * [REQ-channel-014.S3] The Series tab offers AI, the Channel tab does not. Interaction-only: the
 * Channel-tab custom-field surface is captured by `CustomFieldsWithRemoved`.
 */
export const CustomFieldsTabOffersAi = meta.story({
  name: '[REQ-channel-014.S3] Custom fields Series tab offers AI',
  tags: ['no-visual'],
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        fieldDefinitions: [channelField('tagline', 'Tagline')],
        channelFieldValues: { tagline: 'Follow the money' },
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    await userEvent.click(byId(canvas, UI.editCustomFieldsButton));
    const modal = within(await findCustomFieldsModal());

    await step('the Series tab offers AI filled-by and shows its own count', async () => {
      const seriesTab = byId(modal, UI.customFieldLevelTab('Series'));
      await userEvent.click(seriesTab);
      await expect(seriesTab).toHaveAttribute('aria-selected', 'true');
      const filledBy = byId(modal, UI.fieldFilledBySelect) as HTMLSelectElement;
      await expect(within(filledBy).getByRole('option', { name: 'AI' })).toBeInTheDocument();
      await expect(canvas.getByText('Series: 0')).toBeInTheDocument();
    });

    await step('the Episode tab offers AI too, so the rule is level-scoped', async () => {
      await userEvent.click(byId(modal, UI.customFieldLevelTab('Episode')));
      const filledBy = byId(modal, UI.fieldFilledBySelect) as HTMLSelectElement;
      await expect(within(filledBy).getByRole('option', { name: 'AI' })).toBeInTheDocument();
      await expect(canvas.getByText('Episode: 0')).toBeInTheDocument();
    });
  },
});

/** [REQ-channel-014.S1] Delete channel was clicked: the confirmation is shown. */
const deleteConfirmServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const DeleteConfirmOpen = meta.story({
  name: '[REQ-channel-014.S1] Delete confirm open',
  parameters: deleteConfirmServer.parameters,
  render: driven(deleteConfirmServer, async () => {
    await userEvent.click(await findById(screen, UI.deleteChannelButton));
    await findById(screen, UI.confirmDeleteButton);
  }),
  play: async ({ canvasElement, step }) => {
    await deleteConfirmServer.settled();
    const canvas = within(canvasElement);

    await step('Delete channel is replaced by Confirm delete and Cancel', async () => {
      await expect(await findById(canvas, UI.confirmDeleteButton)).toBeInTheDocument();
      await expect(byId(canvas, UI.cancelDeleteButton)).toBeInTheDocument();
      await expect(queryById(canvas, UI.deleteChannelButton)).toBeNull();
    });

    await step('the channel is still shown and no write was sent', async () => {
      await expect(canvas.getByRole('heading', { level: 1 })).toHaveTextContent('Anon Analyst');
      await expect(deleteConfirmServer.server().spies.channelsDelete).not.toHaveBeenCalled();
      await expect(deleteConfirmServer.server().current('ch_1')?.id).toBe('ch_1');
    });
  },
});

/**
 * [REQ-channel-014.S1] Cancel returns to the single `Delete channel` control. Interaction-only:
 * the confirmation itself is captured by `DeleteConfirmOpen`.
 */
export const DeleteConfirmCancelled = meta.story({
  name: '[REQ-channel-014.S1] Delete confirm cancelled',
  tags: ['no-visual'],
  parameters: deleteConfirmServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await findById(canvas, UI.deleteChannelButton));
    await findById(canvas, UI.confirmDeleteButton);

    await step('Cancel returns to the single Delete channel control, writing nothing', async () => {
      await userEvent.click(byId(canvas, UI.cancelDeleteButton));
      await expect(await findById(canvas, UI.deleteChannelButton)).toBeInTheDocument();
      await expect(queryById(canvas, UI.confirmDeleteButton)).toBeNull();
      await expect(deleteConfirmServer.server().spies.channelsDelete).not.toHaveBeenCalled();
    });
  },
});

/**
 * [REQ-channel-018.S1] A step toggle is held pending: the toggle is disabled, the other write
 * controls are disabled too, and a second click sends nothing. The story ends with the write still
 * pending, which is the state the visual layer captures.
 */
const pendingToggleServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const WritePendingDisabled = meta.story({
  name: '[REQ-channel-018.S1][REQ-channel-018.S2][REQ-channel-018.S3] Write pending disabled',
  parameters: pendingToggleServer.parameters,
  render: driven(pendingToggleServer, async () => {
    await screen.findByRole('heading', { level: 1 });
    pendingToggleServer.server().hold('setStepReview');
    // `fireEvent` flushes synchronously, so the pending state is on screen before the first paint.
    fireEvent.click(byId(screen, UI.toggleStepReviewButtonMatch('script')));
    await screen.findByText('Updating review map…');
  }),
  play: async ({ canvasElement, step }) => {
    await pendingToggleServer.settled();
    const canvas = within(canvasElement);
    const server = pendingToggleServer.server();

    await step('the held step toggle is disabled and still reads Owner', async () => {
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toBeDisabled();
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent(
        'Owner',
      );
      await expect(toastRegion()).toHaveTextContent('Updating review map…');
    });

    await step('N1: every other write control is disabled while it is pending', async () => {
      await expect(byId(canvas, UI.editChannelButton)).toBeDisabled();
      await expect(byId(canvas, UI.deleteChannelButton)).toBeDisabled();
      await expect(byId(canvas, UI.salvageModeSelect)).toBeDisabled();
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('topic'))).toBeDisabled();
      const firstOutputHandle = UI.dragOutputHandle(FINANCE_OUTPUTS[0]!.name);
      await expect(byId(canvas, firstOutputHandle)).toBeDisabled();
      await userEvent.click(byId(canvas, UI.editCustomFieldsButton));
      const modal = await findCustomFieldsModal();
      await expect(byId(within(modal), UI.saveFieldsButton)).toBeDisabled();
      await userEvent.keyboard('{Escape}');
    });

    await step('a second click on the disabled toggle sends no second request', async () => {
      await userEvent.click(byId(canvas, UI.toggleStepReviewButtonMatch('script')));
      await expect(server.spies.channelsSetStepReview).toHaveBeenCalledTimes(1);
    });
  },
});

/**
 * [REQ-channel-018.S1] The held step toggle settles: the control is enabled again and shows the
 * server-confirmed mode. Interaction-only: the pending surface is `WritePendingDisabled`.
 */
const settledToggleServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const WritePendingSettles = meta.story({
  name: '[REQ-channel-018.S1] Write pending settles to the confirmed mode',
  tags: ['no-visual'],
  parameters: settledToggleServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = settledToggleServer.server();
    await canvas.findByRole('heading', { level: 1 });
    const hold = server.hold('setStepReview');

    await step('M2: the server answer enables the toggle and shows Auto', async () => {
      await userEvent.click(byId(canvas, UI.toggleStepReviewButtonMatch('script')));
      await hold.arrived;
      hold.release();
      await waitFor(() =>
        expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent('Auto'),
      );
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toBeEnabled();
      await expect(byId(canvas, UI.editChannelButton)).toBeEnabled();
      await expect(server.spies.channelsSetStepReview).toHaveBeenCalledTimes(1);
    });
  },
});

/**
 * [REQ-channel-018.S2] A description save is held pending: `Save description` is disabled, the
 * editor inputs are read-only, and a second click sends no second update. Interaction-only: the
 * pending-control surface is `WritePendingDisabled`.
 */
const pendingSaveServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const SavePendingDisabled = meta.story({
  name: '[REQ-channel-018.S2] Save pending disabled',
  tags: ['no-visual'],
  parameters: pendingSaveServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = pendingSaveServer.server();
    await canvas.findByRole('heading', { level: 1 });
    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findById(screen, UI.editChannelModal));
    const description = (await findById(
      modal,
      UI.channelDetailDescriptionInput,
    )) as HTMLTextAreaElement;
    await userEvent.clear(description);
    await userEvent.type(description, 'Edited once.');
    const hold = server.hold('update');

    await step('the held save is disabled and the inputs are read-only', async () => {
      await userEvent.click(byId(modal, UI.saveDescriptionButton));
      await hold.arrived;
      await expect(byId(modal, UI.saveDescriptionButton)).toBeDisabled();
      await expect(description).toHaveAttribute('readonly');
      await expect(byId(modal, UI.channelDetailNameInput)).toHaveAttribute('readonly');
      await userEvent.click(byId(modal, UI.saveDescriptionButton));
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    });

    await step('M2: the answer re-enables Save and keeps one update', async () => {
      hold.release();
      await waitFor(() => expect(byId(modal, UI.saveDescriptionButton)).toBeEnabled());
      await expect(description).not.toHaveAttribute('readonly');
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
      await expect(server.current('ch_1')?.description).toBe('Edited once.');
    });
  },
});

/**
 * [REQ-channel-018.S3] A delete is held pending: every other write control is disabled and neither
 * `setStepReview` nor `update` is sent. Interaction-only: the pending surface is
 * `WritePendingDisabled`.
 */
const pendingDeleteServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const DeletePendingBlocksWrites = meta.story({
  name: '[REQ-channel-018.S3] Delete pending blocks other writes',
  tags: ['no-visual'],
  parameters: pendingDeleteServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = pendingDeleteServer.server();
    await canvas.findByRole('heading', { level: 1 });
    const hold = server.hold('delete');

    await step('N1: while the delete is pending no other write can start', async () => {
      await userEvent.click(byId(canvas, UI.deleteChannelButton));
      await userEvent.click(byId(canvas, UI.confirmDeleteButton));
      await hold.arrived;
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toBeDisabled();
      await expect(byId(canvas, UI.editChannelButton)).toBeDisabled();
      await userEvent.click(byId(canvas, UI.toggleStepReviewButtonMatch('script')));
      await userEvent.click(byId(canvas, UI.editChannelButton));
      await expect(server.spies.channelsSetStepReview).not.toHaveBeenCalled();
      await expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
    });

    await step('the confirmed delete removes the channel from the server', async () => {
      hold.release();
      await waitFor(() => expect(server.current('ch_1')).toBeUndefined());
      await expect(await canvas.findByText('Channel not found')).toBeInTheDocument();
    });
  },
});

/** [REQ-channel-019.S4] A dirty description draft keeps its text and shows Changed elsewhere. */
const changedElsewhereServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ChangedElsewhereDirtyDraft = meta.story({
  name: '[REQ-channel-019.S4] Changed elsewhere dirty draft',
  parameters: changedElsewhereServer.parameters,
  render: driven(changedElsewhereServer, async (server) => {
    await userEvent.click(await findById(screen, UI.editChannelButton));
    const modal = within(await findById(screen, UI.editChannelModal));
    const description = await findById(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(description);
    await userEvent.type(description, 'My draft.');
    // Another tab saves a different description; the next confirmed write shows it.
    server.changeElsewhere('ch_1', (channel) => {
      channel.description = 'Their version.';
    });
    await userEvent.click(byId(screen, UI.toggleStepReviewButtonMatch('script')));
    await waitFor(() => expect(screen.getByText('Changed elsewhere')).toBeInTheDocument());
  }),
  play: async ({ canvasElement, step }) => {
    await changedElsewhereServer.settled();
    const canvas = within(canvasElement);
    const modal = within(
      screen.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );

    await step('the dirty draft is kept and labelled Changed elsewhere', async () => {
      await expect(await modal.findByText('Changed elsewhere')).toBeInTheDocument();
      await expect(byId(modal, UI.channelDetailDescriptionInput)).toHaveValue('My draft.');
      await expect(modal.getAllByText('Changed elsewhere')).toHaveLength(1);
    });

    await step('the other parts follow the server and the header keeps the name', async () => {
      await expect(byId(modal, UI.channelDetailNameInput)).toHaveValue('Anon Analyst');
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent(
        'Auto',
      );
    });
  },
});

/** [REQ-channel-022.S3] A stale plan save: the conflict toast, then the server's plan. */
const planConflictServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const PlanConflictToast = meta.story({
  name: '[REQ-channel-022.S3] Plan conflict toast',
  parameters: planConflictServer.parameters,
  render: driven(planConflictServer, async (server) => {
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() =>
      expect(byId(screen, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent('Owner'),
    );
    // Another tab sets script to Auto; this page does not refetch, so its base plan is stale.
    server.changeElsewhere('ch_1', (channel) => {
      channel.outputPlan.types = channel.outputPlan.types.map((type) =>
        type.step === 'script' ? { ...type, approver: 'agent' as const } : type,
      );
    });
    await userEvent.selectOptions(byId(screen, UI.salvageModeSelect), 'manual');
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Save failed: Output plan changed elsewhere'),
    );
  }),
  play: async ({ canvasElement, step }) => {
    await planConflictServer.settled();
    const canvas = within(canvasElement);
    const server = planConflictServer.server();

    await step('the conflict toast carries the server reason', async () => {
      const region = toastRegion();
      await expect(region).toHaveTextContent('Save failed: Output plan changed elsewhere');
      await expect(toastWithStatus(region, 'error')).not.toBeNull();
      await expect(region).not.toHaveTextContent('Saving output plan…');
    });

    await step('the page then shows the stored plan, not the rejected one', async () => {
      await expect(byId(canvas, UI.salvageModeSelect)).toHaveValue('ai');
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent(
        'Auto',
      );
      await expect(server.current('ch_1')?.outputPlan.salvage).toBe('ai');
      await expect(
        server
          .current('ch_1')
          ?.outputPlan.types.filter((type) => type.step === 'script')
          .every((type) => type.approver === 'agent'),
      ).toBe(true);
    });
  },
});

/** [REQ-channel-023.S4] A stale fields save: the conflict toast, then the server's labels. */
const definitionsConflictServer = storyServer(() =>
  createFakeChannelServer([
    financeChannel({
      fieldDefinitions: [channelField('tagline', 'Tagline')],
      channelFieldValues: { tagline: 'Follow the money' },
    }),
  ]),
);

export const DefinitionsConflictToast = meta.story({
  name: '[REQ-channel-023.S4] Definitions conflict toast',
  parameters: definitionsConflictServer.parameters,
  render: driven(definitionsConflictServer, async (server) => {
    await screen.findByRole('heading', { level: 1 });
    // Another tab relabels Tagline to Motto; this page does not refetch, so its base is stale.
    server.changeElsewhere('ch_1', (channel) => {
      channel.fieldDefinitions = channel.fieldDefinitions.map((definition) =>
        definition.key === 'tagline' ? { ...definition, label: 'Motto' } : definition,
      );
    });
    await userEvent.click(byId(screen, UI.editCustomFieldsButton));
    const modal = within(await findCustomFieldsModal());
    await userEvent.type(byId(modal, UI.fieldLabelInput), 'Sign-off');
    await userEvent.click(byId(modal, UI.saveFieldsButton));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Save failed: Field definitions changed elsewhere'),
    );
  }),
  play: async ({ step }) => {
    await definitionsConflictServer.settled();
    const modal = within(customFieldsModal());
    const server = definitionsConflictServer.server();

    await step('the conflict toast is shown and the field draft is kept', async () => {
      const region = toastRegion();
      await expect(region).toHaveTextContent('Save failed: Field definitions changed elsewhere');
      await expect(toastWithStatus(region, 'error')).not.toBeNull();
      await expect(byId(modal, UI.fieldLabelInput)).toHaveValue('Sign-off');
    });

    await step('the page shows the server label and no Tagline', async () => {
      await expect((await modal.findAllByText('Motto')).length).toBeGreaterThan(0);
      await expect(modal.queryAllByText('Tagline')).toHaveLength(0);
      await expect(server.current('ch_1')?.fieldDefinitions.map((entry) => entry.label)).toEqual([
        'Motto',
      ]);
    });
  },
});

/** [REQ-channel-015.S2] A rejected save shows the reason and keeps the draft. */
const validationServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ValidationErrorToast = meta.story({
  name: '[REQ-channel-015.S2] Validation error toast',
  parameters: validationServer.parameters,
  render: driven(validationServer, async (server) => {
    await userEvent.click(await findById(screen, UI.editChannelButton));
    const modal = within(await findById(screen, UI.editChannelModal));
    const description = await findById(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(description);
    await userEvent.type(description, 'One. Two. Three. Four.');
    server.failNext('update', LEAN_DESCRIPTION_ERROR, 'BAD_REQUEST');
    await userEvent.click(byId(modal, UI.saveDescriptionButton));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent(`Save failed: ${LEAN_DESCRIPTION_ERROR}`),
    );
  }),
  play: async ({ step }) => {
    await validationServer.settled();
    const modal = within(
      screen.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );
    const server = validationServer.server();

    await step('M3: the toast turns into the error with the server reason', async () => {
      const region = toastRegion();
      await expect(region).toHaveTextContent('Save failed:');
      await expect(region).toHaveTextContent(
        'Description must be lean (at most 3 sentences and 500 characters)',
      );
      await expect(region).not.toHaveTextContent('Saving…');
      await expect(toastWithStatus(region, 'error')).not.toBeNull();
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    });

    await step('the rejected draft is kept and was not written to the server', async () => {
      await expect(byId(modal, UI.channelDetailDescriptionInput)).toHaveValue(
        'One. Two. Three. Four.',
      );
      await expect(server.current('ch_1')?.description).toBe(
        'Plain-English breakdowns of public filings.',
      );
    });
  },
});

/**
 * [REQ-channel-019.S6] Save again retries the kept draft and the input becomes clean.
 * Interaction-only: the rejected-draft surface is `ValidationErrorToast`.
 */
const retrySaveServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ValidationErrorRetriesTheDraft = meta.story({
  name: '[REQ-channel-019.S6] Validation error retries the kept draft',
  tags: ['no-visual'],
  parameters: retrySaveServer.parameters,
  render: driven(retrySaveServer, async (server) => {
    await userEvent.click(await findById(screen, UI.editChannelButton));
    const modal = within(await findById(screen, UI.editChannelModal));
    const description = await findById(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(description);
    await userEvent.type(description, 'Draft to keep.');
    server.failNext('update', 'Database unavailable', 'INTERNAL_SERVER_ERROR');
    await userEvent.click(byId(modal, UI.saveDescriptionButton));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Save failed: Database unavailable'),
    );
  }),
  play: async ({ step }) => {
    await retrySaveServer.settled();
    const modal = within(
      screen.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );
    const server = retrySaveServer.server();

    await step('M6 / N3: the failure kept the draft', async () => {
      await expect(toastRegion()).toHaveTextContent('Save failed: Database unavailable');
      await expect(byId(modal, UI.channelDetailDescriptionInput)).toHaveValue('Draft to keep.');
    });

    await step('Save again sends the same draft and the input becomes clean', async () => {
      await userEvent.click(byId(modal, UI.saveDescriptionButton));
      await waitFor(() => expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(2));
      await expect(server.spies.channelsUpdate.mock.calls[1]?.[0]).toEqual({
        channelId: 'ch_1',
        description: 'Draft to keep.',
      });
      await expect(server.current('ch_1')?.description).toBe('Draft to keep.');
      await waitFor(() =>
        expect(byId(modal, UI.channelDetailDescriptionInput)).toHaveValue('Draft to keep.'),
      );
    });
  },
});

/** [REQ-channel-014.S4] A rejected step toggle keeps the old mode and shows the reason. */
const toggleFailureServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const StepToggleFailedKeepsOldMode = meta.story({
  name: '[REQ-channel-014.S4] Step toggle failed keeps old mode',
  tags: ['no-visual'],
  parameters: toggleFailureServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = toggleFailureServer.server();
    await canvas.findByRole('heading', { level: 1 });
    server.failNext('setStepReview', 'Review store down');

    await step('the failure toast carries the reason', async () => {
      await userEvent.click(byId(canvas, UI.toggleStepReviewButtonMatch('script')));
      await waitFor(() =>
        expect(toastRegion()).toHaveTextContent('Review update failed: Review store down'),
      );
      await expect(toastWithStatus(toastRegion(), 'error')).not.toBeNull();
    });

    await step('N2: the toggle still reads Owner and the server kept the mode', async () => {
      await waitFor(() =>
        expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toBeEnabled(),
      );
      await expect(byId(canvas, UI.toggleStepReviewButtonMatch('script'))).toHaveTextContent(
        'Owner',
      );
      await expect(
        server.current('ch_1')?.reviewMap.steps.find((entry) => entry.step === 'script')?.mode,
      ).toBe('owner');
    });
  },
});

/** [REQ-channel-028.S1] EntityHeader renders one derived EntityStatusBadge (Producing). */
export const EntityStatusHeaderProducing = meta.story({
  name: '[REQ-channel-028.S1] EntityHeader status Producing',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: true, waitingCount: 0, activeItemsCount: 2 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    const badges = canvas.getAllByTestId(TID.entityStatusBadge);
    await expect(badges).toHaveLength(1);
    await expect(badges[0]).toHaveTextContent('Producing');
    await expect(badges[0]).toHaveAttribute('data-status', 'producing');
  },
});

/** [REQ-channel-028.S2] Setup EntityStatusBadge in EntityHeader exposes plan refusal on hover, focus, click. */
export const EntityHeaderSetupRefusal = meta.story({
  name: '[REQ-channel-028.S2] EntityHeader Setup refusal popover',
  tags: ['no-visual'],
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        niche: 'custom',
        outputPlan: { salvage: 'ai', types: [] },
        planValidation: { valid: false, refusal: 'No outputs', problems: [] },
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const badge = await canvas.findByTestId(TID.entityStatusBadge);
    await expect(badge).toHaveTextContent('Setup');
    await userEvent.hover(badge);
    await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent(
      'No outputs',
    );
    await userEvent.keyboard('{Escape}');
    badge.focus();
    await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent(
      'No outputs',
    );
    await userEvent.keyboard('{Escape}');
    await userEvent.click(badge);
    await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent(
      'No outputs',
    );
    await userEvent.keyboard('{Escape}');
  },
});

/** [REQ-channel-029.S1] Idle channel omits activityZone and "Nothing in production". */
export const IdleNoActivityZone = meta.story({
  name: '[REQ-channel-029.S1] Idle channel omits activity zone',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: false, waitingCount: 0, activeItemsCount: 0 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    await expect(canvas.queryByTestId(TID.activityZone)).toBeNull();
    await expect(canvas.queryByText('Nothing in production')).toBeNull();
  },
});

/** [REQ-channel-029.S2] Active/waiting production work renders in activityZone directly under EntityHeader. */
export const ActivityZoneActiveOrWaiting = meta.story({
  name: '[REQ-channel-029.S2] Activity zone active or waiting',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: true, waitingCount: 1, activeItemsCount: 2 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    const zone = await canvas.findByTestId(TID.activityZone);
    await expect(zone).toBeInTheDocument();
  },
});

/** [REQ-channel-030.S1] Five steps render in a vertical Mantine Timeline without step numbering. */
export const PipelineTimeline = meta.story({
  name: '[REQ-channel-030.S1] Pipeline steps Timeline',
  parameters: storyServer(() => createFakeChannelServer([financeChannel()])).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
      await expect(canvas.getByTestId(TID.stepTimelineItem(step))).toBeInTheDocument();
    }
    await expect(canvas.queryByText(/^\s*1\.\s+Topic/)).toBeNull();
  },
});

/** [REQ-channel-030.S2] Reorder outputs via row Menu Move up/down and keyboard DnD. */
const reorderServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ReorderOutputs = meta.story({
  name: '[REQ-channel-030.S2] Reorder outputs via Menu and keyboard DnD',
  tags: ['no-visual'],
  parameters: reorderServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const server = reorderServer.server();
    await canvas.findByRole('heading', { level: 1 });

    await userEvent.click(byId(canvas, UI.outputActionsMenu('Thumbnail B')));
    await userEvent.click(await findById(screen, UI.moveUpMenuItem));
    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));

    const handle = byId(canvas, UI.dragOutputHandle('Thumbnail A'));
    handle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.keyboard(' ');
    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2));
  },
});

/** [REQ-channel-030.S3] Fixed-step kind stays in its step while document output can move across steps. */
const fixedVsDocServer = storyServer(() =>
  createFakeChannelServer([
    financeChannel({
      outputPlan: {
        salvage: 'ai',
        types: [
          {
            id: 'out_script',
            name: 'Script',
            kind: 'script',
            step: 'script',
            brief: '',
            checklist: [],
            partChecklist: [],
            approver: 'owner',
            settings: {},
          },
          {
            id: 'out_disclaimer',
            name: 'Disclaimer',
            kind: 'document',
            step: 'script',
            brief: '',
            checklist: [],
            partChecklist: [],
            approver: 'agent',
            settings: {},
          },
        ],
      },
    }),
  ]),
);

export const FixedKindVsDocumentMove = meta.story({
  name: '[REQ-channel-030.S3] Fixed kind stays in step while document moves',
  tags: ['no-visual'],
  parameters: fixedVsDocServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const server = fixedVsDocServer.server();
    await canvas.findByRole('heading', { level: 1 });

    await userEvent.click(byId(canvas, UI.outputActionsMenu('Script')));
    await expect(await findById(screen, UI.moveDownMenuItem)).toBeDisabled();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(byId(canvas, UI.outputActionsMenu('Disclaimer')));
    await userEvent.click(await findById(screen, UI.moveDownMenuItem));
    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
  },
});

/** [REQ-channel-030.S4] Failed or conflicted reorder rolls back to server order. */
const reorderConflictServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ReorderConflictRollback = meta.story({
  name: '[REQ-channel-030.S4] Reorder conflict rolls back',
  tags: ['no-visual'],
  parameters: reorderConflictServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const server = reorderConflictServer.server();
    await canvas.findByRole('heading', { level: 1 });
    server.failNext('updateOutputPlan', 'Output plan changed elsewhere', 'CONFLICT');

    await userEvent.click(byId(canvas, UI.outputActionsMenu('Thumbnail B')));
    await userEvent.click(await findById(screen, UI.moveUpMenuItem));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Output plan changed elsewhere'));
    const assembly = canvas.getByTestId(TID.stepTimelineItem('assembly'));
    const names = within(assembly)
      .getAllByTestId(TID.outputItemName)
      .map((el) => el.textContent);
    await expect(names).toEqual(['Video', 'Package', 'Thumbnail A', 'Thumbnail B', 'Shorts']);
  },
});

/** [REQ-channel-031.S3] Add preset fields in CustomFieldsModal adds missing and restores removed preset fields. */
const presetFieldsServer = storyServer(() =>
  createFakeChannelServer([
    financeChannel({
      fieldDefinitions: [
        channelField('target-audience', 'Target Audience'),
        channelField('house-tone', 'House Tone', { removed: true }),
      ],
    }),
  ]),
);

export const AddPresetFieldsModal = meta.story({
  name: '[REQ-channel-031.S3] Add preset fields in CustomFieldsModal',
  tags: ['no-visual'],
  parameters: presetFieldsServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const server = presetFieldsServer.server();
    await canvas.findByRole('heading', { level: 1 });

    await userEvent.click(byId(canvas, UI.editCustomFieldsButton));
    const modal = within(await findCustomFieldsModal());
    await userEvent.click(byId(modal, UI.addPresetFieldsButton));
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalled());
  },
});

/** [REQ-channel-032.S1] Description card is read-only and Edit channel opens Modal. */
const editModalCleanServer = storyServer(() =>
  createFakeChannelServer([
    financeChannel({
      fieldDefinitions: [channelField('tagline', 'Tagline')],
      channelFieldValues: { tagline: 'Follow the money' },
    }),
  ]),
);

export const EditChannelModalClean = meta.story({
  name: '[REQ-channel-032.S1] Edit channel Modal clean',
  parameters: editModalCleanServer.parameters,
  render: driven(editModalCleanServer, async () => {
    await userEvent.click(await findById(screen, UI.editChannelButton));
    await findById(screen, UI.editChannelModal);
  }),
  play: async ({ canvasElement }) => {
    await editModalCleanServer.settled();
    const canvas = within(canvasElement);
    await expect(queryById(canvas, UI.channelDetailDescriptionInput)).toBeNull();
    const modal = within(
      screen.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );
    await expect(byId(modal, UI.channelDetailNameInput)).toHaveValue('Anon Analyst');
  },
});

/** [REQ-channel-032.S2] Closing Edit channel Modal with dirty draft confirms Discard changes / Keep editing. */
const editModalDirtyServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const EditChannelModalDirtyConfirm = meta.story({
  name: '[REQ-channel-032.S2] Edit channel Modal dirty close confirm',
  tags: ['no-visual'],
  parameters: editModalDirtyServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findById(screen, UI.editChannelModal));
    const desc = byId(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(desc);
    await userEvent.type(desc, 'Unsaved edit.');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(await findById(modal, UI.keepEditingButton));
    await expect(desc).toHaveValue('Unsaved edit.');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(await findById(modal, UI.discardChangesButton));
    await waitFor(() => expect(queryById(screen, UI.editChannelModal)).toBeNull());
  },
});

/** [REQ-channel-032.S3] Saving in Edit channel Modal updates read-only summary card. */
const editModalSaveServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const EditChannelModalSave = meta.story({
  name: '[REQ-channel-032.S3] Edit channel Modal save updates summary card',
  tags: ['no-visual'],
  parameters: editModalSaveServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { level: 1 });
    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findById(screen, UI.editChannelModal));
    const desc = byId(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(desc);
    await userEvent.type(desc, 'Updated lean description.');
    await userEvent.click(byId(modal, UI.saveDescriptionButton));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Saved'));
    await expect(await canvas.findByText('Updated lean description.')).toBeInTheDocument();
  },
});
