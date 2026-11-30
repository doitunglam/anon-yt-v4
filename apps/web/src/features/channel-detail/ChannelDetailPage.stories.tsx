import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  LEAN_DESCRIPTION_ERROR,
  type ChannelDetail,
  type FieldDefinition,
  type OutputType,
} from '@aio/contract';
import preview from '../../../.storybook/preview';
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

/** [REQ-channel-014.S1] The channel read is still in flight: the page shows its loading card. */
export const Loading = meta.story({
  name: '[REQ-channel-014.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ channelsGet: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading channel…')).toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'Save description' })).toBeNull();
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
    await expect(canvas.queryByRole('button', { name: 'Save description' })).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Save fields' })).toBeNull();
    await expect(canvas.queryByLabelText('Channel description')).toBeNull();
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
    await expect(canvas.queryByRole('button', { name: 'Save description' })).toBeNull();
  },
});

/** [REQ-channel-014.S1][REQ-channel-014.S3] The five layered cards of a default finance channel. */
const defaultServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const PopulatedFinanceDefault = meta.story({
  name: '[REQ-channel-014.S1][REQ-channel-014.S3] Populated finance default',
  parameters: defaultServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header, Now, Outputs, Custom Fields and Description cards render', async () => {
      await expect(await canvas.findByRole('heading', { level: 1 })).toHaveTextContent(
        'Anon Analyst',
      );
      await expect(canvas.getByRole('heading', { name: 'Now' })).toBeInTheDocument();
      await expect(
        canvas.getByRole('heading', { name: 'Outputs & Review Map' }),
      ).toBeInTheDocument();
      await expect(canvas.getByRole('heading', { name: 'Custom Fields' })).toBeInTheDocument();
      await expect(
        canvas.getByRole('heading', { name: 'Description & Channel Values' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Nothing in production')).toBeInTheDocument();
      await expect(canvas.getByText('English · 14 outputs')).toBeInTheDocument();
      await expect(canvas.getByText('Ready')).toBeInTheDocument();
    });

    await step('all 14 outputs are listed in the five steps', async () => {
      await expect(canvas.getAllByRole('listitem')).toHaveLength(14);
      await expect(canvas.getByRole('button', { name: 'Toggle topic review' })).toHaveTextContent(
        'Owner',
      );
      await expect(
        canvas.getByRole('button', { name: 'Toggle assembly review' }),
      ).toHaveTextContent('Owner');
      await expect(canvas.queryByText('Full vibe')).toBeNull();
    });

    await step('N1: the Channel tab offers no AI filled-by option', async () => {
      const filledBy = canvas.getByLabelText('Filled by') as HTMLSelectElement;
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

    await step('the header refuses readiness and names the reason', async () => {
      await expect((await canvas.findAllByText('Script needs Fact sheet')).length).toBeGreaterThan(
        0,
      );
      await expect(canvas.queryByText('Ready')).toBeNull();
    });

    await step('the refusal and the problem badge are both destructive, 13 outputs', async () => {
      const badges = canvas.getAllByText('Script needs Fact sheet');
      await expect(badges).toHaveLength(2);
      for (const badge of badges) await expect(badge).toHaveClass('status-badge--failed');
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
    await userEvent.click(await screen.findByRole('button', { name: 'Toggle script review' }));
    await waitFor(() => expect(screen.getByText('Full vibe')).toBeInTheDocument());
  }),
  play: async ({ canvasElement, step }) => {
    await fullVibeServer.settled();
    const canvas = within(canvasElement);

    await step('the script step is Auto and every output in it is Agent', async () => {
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
        'Auto',
      );
      const scriptStep = canvas.getByText('3. Script').closest('.step-row') as HTMLElement;
      await expect(within(scriptStep).queryByText('You')).toBeNull();
      await expect(within(scriptStep).getAllByText('Agent')).toHaveLength(4);
    });

    await step('all five steps are Auto and the Full vibe badge is shown', async () => {
      await expect(canvas.getByText('Full vibe')).toBeInTheDocument();
      for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
        await expect(
          canvas.getByRole('button', { name: `Toggle ${step} review` }),
        ).toHaveTextContent('Auto');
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

    await expect(
      await canvas.findByText('Producing 3 active items (1 waiting for review)'),
    ).toBeInTheDocument();
    await expect(canvas.queryByText('Nothing in production')).toBeNull();
  },
});

/** [REQ-channel-014.S1] The add-output panel is open on a fixed-step kind. */
const addOutputServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const AddOutputPanelOpen = meta.story({
  name: '[REQ-channel-014.S1] Add output panel open',
  parameters: addOutputServer.parameters,
  render: driven(addOutputServer, async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Add output' }));
    await screen.findByLabelText('Output name');
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'series-plan');
    await waitFor(() => expect(screen.getByLabelText('Step')).toBeDisabled());
  }),
  play: async ({ canvasElement, step }) => {
    await addOutputServer.settled();
    const canvas = within(canvasElement);

    await step('the panel shows name, kind, step, approver and brief fields', async () => {
      await expect(await canvas.findByLabelText('Output name')).toBeInTheDocument();
      await expect(canvas.getByLabelText('Kind')).toHaveValue('series-plan');
      await expect(canvas.getByLabelText('Approver')).toHaveValue('agent');
      await expect(canvas.getByLabelText('Brief')).toHaveValue('');
      await expect(canvas.getByRole('button', { name: 'Save new output' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Close editor' })).toBeInTheDocument();
    });

    await step('a fixed-step kind locks the step select to that step', async () => {
      const stepSelect = canvas.getByLabelText('Step') as HTMLSelectElement;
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
      await expect(canvas.getByText('Removed fields (values preserved):')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
      await expect(canvas.getAllByText('Old note')).toHaveLength(1);
      await expect(canvas.getByText('Channel: 1')).toBeInTheDocument();
      await expect(canvas.getByText('Series: 0')).toBeInTheDocument();
      await expect(canvas.getByText('Episode: 0')).toBeInTheDocument();
    });

    await step('N1: the Channel tab offers no AI filled-by option', async () => {
      await expect(canvas.getByRole('tab', { name: 'Channel' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const channelFilledBy = canvas.getByLabelText('Filled by') as HTMLSelectElement;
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

    await step('the Series tab offers AI filled-by and shows its own count', async () => {
      await userEvent.click(canvas.getByRole('tab', { name: 'Series' }));
      await expect(canvas.getByRole('tab', { name: 'Series' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const filledBy = canvas.getByLabelText('Filled by') as HTMLSelectElement;
      await expect(within(filledBy).getByRole('option', { name: 'AI' })).toBeInTheDocument();
      await expect(canvas.getByText('Series: 0')).toBeInTheDocument();
    });

    await step('the Episode tab offers AI too, so the rule is level-scoped', async () => {
      await userEvent.click(canvas.getByRole('tab', { name: 'Episode' }));
      const filledBy = canvas.getByLabelText('Filled by') as HTMLSelectElement;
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
    await userEvent.click(await screen.findByRole('button', { name: 'Delete channel' }));
    await screen.findByRole('button', { name: 'Confirm delete' });
  }),
  play: async ({ canvasElement, step }) => {
    await deleteConfirmServer.settled();
    const canvas = within(canvasElement);

    await step('Delete channel is replaced by Confirm delete and Cancel', async () => {
      await expect(
        await canvas.findByRole('button', { name: 'Confirm delete' }),
      ).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: 'Delete channel' })).toBeNull();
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
    await userEvent.click(await canvas.findByRole('button', { name: 'Delete channel' }));
    await canvas.findByRole('button', { name: 'Confirm delete' });

    await step('Cancel returns to the single Delete channel control, writing nothing', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Cancel' }));
      await expect(
        await canvas.findByRole('button', { name: 'Delete channel' }),
      ).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: 'Confirm delete' })).toBeNull();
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
    fireEvent.click(screen.getByRole('button', { name: 'Toggle script review' }));
    await screen.findByText('Updating review map…');
  }),
  play: async ({ canvasElement, step }) => {
    await pendingToggleServer.settled();
    const canvas = within(canvasElement);
    const server = pendingToggleServer.server();

    await step('the held step toggle is disabled and still reads Owner', async () => {
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
        'Owner',
      );
      await expect(canvas.getByRole('status')).toHaveTextContent('Updating review map…');
    });

    await step('N1: every other write control is disabled while it is pending', async () => {
      await expect(canvas.getByRole('button', { name: 'Save description' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Save fields' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Delete channel' })).toBeDisabled();
      await expect(canvas.getByLabelText('Salvage')).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Toggle topic review' })).toBeDisabled();
      await expect(canvas.getAllByRole('button', { name: /^Remove / })[0]).toBeDisabled();
    });

    await step('a second click on the disabled toggle sends no second request', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Toggle script review' }));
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
      await userEvent.click(canvas.getByRole('button', { name: 'Toggle script review' }));
      await hold.arrived;
      hold.release();
      await waitFor(() =>
        expect(canvas.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
          'Auto',
        ),
      );
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Save description' })).toBeEnabled();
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
    const description = (await canvas.findByLabelText(
      'Channel description',
    )) as HTMLTextAreaElement;
    await userEvent.clear(description);
    await userEvent.type(description, 'Edited once.');
    const hold = server.hold('update');

    await step('the held save is disabled and the inputs are read-only', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Save description' }));
      await hold.arrived;
      await expect(canvas.getByRole('button', { name: 'Save description' })).toBeDisabled();
      await expect(description).toHaveAttribute('readonly');
      await expect(canvas.getByLabelText('Channel name')).toHaveAttribute('readonly');
      await userEvent.click(canvas.getByRole('button', { name: 'Save description' }));
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    });

    await step('M2: the answer re-enables Save and keeps one update', async () => {
      hold.release();
      await waitFor(() =>
        expect(canvas.getByRole('button', { name: 'Save description' })).toBeEnabled(),
      );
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
      await userEvent.click(canvas.getByRole('button', { name: 'Delete channel' }));
      await userEvent.click(canvas.getByRole('button', { name: 'Confirm delete' }));
      await hold.arrived;
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Save description' })).toBeDisabled();
      await userEvent.click(canvas.getByRole('button', { name: 'Toggle script review' }));
      await userEvent.click(canvas.getByRole('button', { name: 'Save description' }));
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
    const description = await screen.findByLabelText('Channel description');
    await userEvent.clear(description);
    await userEvent.type(description, 'My draft.');
    // Another tab saves a different description; the next confirmed write shows it.
    server.changeElsewhere('ch_1', (channel) => {
      channel.description = 'Their version.';
    });
    await userEvent.click(screen.getByRole('button', { name: 'Toggle script review' }));
    await waitFor(() => expect(screen.getByText('Changed elsewhere')).toBeInTheDocument());
  }),
  play: async ({ canvasElement, step }) => {
    await changedElsewhereServer.settled();
    const canvas = within(canvasElement);

    await step('the dirty draft is kept and labelled Changed elsewhere', async () => {
      await expect(await canvas.findByText('Changed elsewhere')).toBeInTheDocument();
      await expect(canvas.getByLabelText('Channel description')).toHaveValue('My draft.');
      await expect(canvas.getAllByText('Changed elsewhere')).toHaveLength(1);
    });

    await step('the other parts follow the server and the header keeps the name', async () => {
      await expect(canvas.getByLabelText('Channel name')).toHaveValue('Anon Analyst');
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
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
      expect(screen.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
        'Owner',
      ),
    );
    // Another tab sets script to Auto; this page does not refetch, so its base plan is stale.
    server.changeElsewhere('ch_1', (channel) => {
      channel.outputPlan.types = channel.outputPlan.types.map((type) =>
        type.step === 'script' ? { ...type, approver: 'agent' as const } : type,
      );
    });
    await userEvent.selectOptions(screen.getByLabelText('Salvage'), 'manual');
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Save failed: Output plan changed elsewhere',
      ),
    );
  }),
  play: async ({ canvasElement, step }) => {
    await planConflictServer.settled();
    const canvas = within(canvasElement);
    const server = planConflictServer.server();

    await step('the conflict toast carries the server reason', async () => {
      const region = canvas.getByRole('status');
      await expect(region).toHaveTextContent('Save failed: Output plan changed elsewhere');
      await expect(region.querySelector('.toast--error')).not.toBeNull();
      await expect(region).not.toHaveTextContent('Saving output plan…');
    });

    await step('the page then shows the stored plan, not the rejected one', async () => {
      await expect(canvas.getByLabelText('Salvage')).toHaveValue('ai');
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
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
    await userEvent.type(screen.getByLabelText('Field label'), 'Sign-off');
    await userEvent.click(screen.getByRole('button', { name: 'Save fields' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Save failed: Field definitions changed elsewhere',
      ),
    );
  }),
  play: async ({ canvasElement, step }) => {
    await definitionsConflictServer.settled();
    const canvas = within(canvasElement);
    const server = definitionsConflictServer.server();

    await step('the conflict toast is shown and the field draft is kept', async () => {
      const region = canvas.getByRole('status');
      await expect(region).toHaveTextContent('Save failed: Field definitions changed elsewhere');
      await expect(region.querySelector('.toast--error')).not.toBeNull();
      await expect(canvas.getByLabelText('Field label')).toHaveValue('Sign-off');
    });

    await step('the page shows the server label and no Tagline', async () => {
      await expect((await canvas.findAllByText('Motto')).length).toBeGreaterThan(0);
      await expect(canvas.queryAllByText('Tagline')).toHaveLength(0);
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
    const description = await screen.findByLabelText('Channel description');
    await userEvent.clear(description);
    await userEvent.type(description, 'One. Two. Three. Four.');
    server.failNext('update', LEAN_DESCRIPTION_ERROR, 'BAD_REQUEST');
    await userEvent.click(screen.getByRole('button', { name: 'Save description' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        `Save failed: ${LEAN_DESCRIPTION_ERROR}`,
      ),
    );
  }),
  play: async ({ canvasElement, step }) => {
    await validationServer.settled();
    const canvas = within(canvasElement);
    const server = validationServer.server();

    await step('M3: the toast turns into the error with the server reason', async () => {
      const region = canvas.getByRole('status');
      await expect(region).toHaveTextContent('Save failed:');
      await expect(region).toHaveTextContent(
        'Description must be lean (at most 3 sentences and 500 characters)',
      );
      await expect(region).not.toHaveTextContent('Saving…');
      await expect(region.querySelector('.toast--error')).not.toBeNull();
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    });

    await step('the rejected draft is kept and was not written to the server', async () => {
      await expect(canvas.getByLabelText('Channel description')).toHaveValue(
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
    const description = await screen.findByLabelText('Channel description');
    await userEvent.clear(description);
    await userEvent.type(description, 'Draft to keep.');
    server.failNext('update', 'Database unavailable', 'INTERNAL_SERVER_ERROR');
    await userEvent.click(screen.getByRole('button', { name: 'Save description' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Save failed: Database unavailable'),
    );
  }),
  play: async ({ canvasElement, step }) => {
    await retrySaveServer.settled();
    const canvas = within(canvasElement);
    const server = retrySaveServer.server();

    await step('M6 / N3: the failure kept the draft', async () => {
      await expect(canvas.getByRole('status')).toHaveTextContent(
        'Save failed: Database unavailable',
      );
      await expect(canvas.getByLabelText('Channel description')).toHaveValue('Draft to keep.');
    });

    await step('Save again sends the same draft and the input becomes clean', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Save description' }));
      await waitFor(() => expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(2));
      await expect(server.spies.channelsUpdate.mock.calls[1]?.[0]).toEqual({
        channelId: 'ch_1',
        description: 'Draft to keep.',
      });
      await expect(server.current('ch_1')?.description).toBe('Draft to keep.');
      await waitFor(() =>
        expect(canvas.getByLabelText('Channel description')).toHaveValue('Draft to keep.'),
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
      await userEvent.click(canvas.getByRole('button', { name: 'Toggle script review' }));
      await waitFor(() =>
        expect(canvas.getByRole('status')).toHaveTextContent(
          'Review update failed: Review store down',
        ),
      );
      await expect(canvas.getByRole('status').querySelector('.toast--error')).not.toBeNull();
    });

    await step('N2: the toggle still reads Owner and the server kept the mode', async () => {
      await waitFor(() =>
        expect(canvas.getByRole('button', { name: 'Toggle script review' })).toBeEnabled(),
      );
      await expect(canvas.getByRole('button', { name: 'Toggle script review' })).toHaveTextContent(
        'Owner',
      );
      await expect(
        server.current('ch_1')?.reviewMap.steps.find((entry) => entry.step === 'script')?.mode,
      ).toBe('owner');
    });
  },
});
