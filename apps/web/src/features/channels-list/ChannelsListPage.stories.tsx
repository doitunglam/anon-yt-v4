import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { ChannelDetail, OutputType } from '@aio/contract';
import preview from '../../../.storybook/preview';
import { TID, UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer, type FakeChannelServer } from '../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelsListPage } from './ChannelsListPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-013: one story per overview-page state —
 * loading, error, empty, mixed readiness, producing, create pending, create success, create error
 * — each with a `play` interaction test.
 *
 * Populated stories run against the stateful fake channels server
 * (`src/test/fake-channel-server.ts`), so the summaries the page renders are derived by the fake
 * the same way the API derives them.
 *
 * `Loading`, `Error`, `Empty` and `Populated` are the four state stories the visual layer already
 * baselines, so they keep their exact names and fixtures and their baselines stay byte-identical.
 * Every story the visual layer captures ends in the state its name describes; the two stories
 * tagged `no-visual` carry interaction-only surfaces whose visuals are covered next door.
 */

/** The 14 finance preset outputs, with the approvers the API seeds (5 owner gates). */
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

/** The fixture the baseline story `Populated` was captured with: do not change it. */
const anonAnalyst: ChannelDetail = makeDefaultChannelDetail({
  id: 'ch_1',
  name: 'Anon Analyst',
  description: 'Plain-English breakdowns of public filings.',
});

/** A custom channel with an empty plan: refused ("No outputs"), full vibe, idle. */
const lab: ChannelDetail = makeDefaultChannelDetail({
  id: 'ch_2',
  name: 'Lab',
  niche: 'custom',
  description: '',
  outputPlan: { salvage: 'ai', types: [] },
  planValidation: { valid: false, refusal: 'No outputs', problems: [] },
  fieldDefinitions: [],
});

/**
 * One fake server per story mount, so a `play` function can hold or fail a call. `settled()`
 * resolves after the story's mount driver finished, so `play` never races it.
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
    drive: (run: (server: FakeChannelServer) => Promise<void>): void => {
      holder.done = run(holder.current!);
    },
    settled: (): Promise<void> => holder.done,
  };
}

/**
 * Runs one mount driver after the page mounts, so the state the story is named after is on screen
 * as soon as it paints — the visual layer captures a settled state, and `play` only asserts.
 */
function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children}</>;
}

/** A query scope: the story canvas, or `screen` for portalled layers (toasts). */
type Scope = Pick<typeof screen, 'getByRole' | 'findByRole' | 'getAllByRole' | 'queryAllByTestId'>;

/** Registry locators (`specs/changes/channel/ui-ids.md`, `shared/ui/test-ids.ts`). */
const nameInput = (scope: Scope) =>
  scope.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name });
const nicheSelect = (scope: Scope) =>
  scope.getByRole(UI.channelNicheSelect.role, { name: UI.channelNicheSelect.name });
const descriptionInput = (scope: Scope) =>
  scope.getByRole(UI.channelDescriptionInput.role, { name: UI.channelDescriptionInput.name });
const createButton = (scope: Scope) =>
  scope.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name });
const channelButton = (scope: Scope, channelName: string) => {
  const id = UI.channelCardSelectButton(channelName);
  return scope.getByRole(id.role, { name: id.name });
};
const findChannelButton = (scope: Scope, channelName: string) => {
  const id = UI.channelCardSelectButton(channelName);
  return scope.findByRole(id.role, { name: id.name });
};
const allChannelButtons = (scope: Scope, channelName: string) => {
  const id = UI.channelCardSelectButton(channelName);
  return scope.getAllByRole(id.role, { name: id.name });
};
/** The live toast region: notifications render in a portal outside the story canvas. */
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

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

const meta = preview.meta({
  title: 'Features/ChannelsListPage',
  component: ChannelsListPage,
  parameters: {
    apiClient: () => createFakeChannelServer([anonAnalyst, lab]).client,
  },
});

/** The list query is still in flight: the page shows its loading copy. */
export const Loading = meta.story({
  parameters: {
    apiClient: () => createMockApiClient({ channelsList: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Loading channels…')).toBeInTheDocument();
    await expect(
      canvas.queryByText('No channels yet. Create one above to get started.'),
    ).toBeNull();
  },
});

/** The list query failed: the page shows the error alert instead of a list. */
export const ErrorState = meta.story({
  name: 'Error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsList: () => Promise.reject(new Error('API is unreachable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Failed to load channels: API is unreachable'),
    ).toBeInTheDocument();
    await expect(canvas.queryByTestId(TID.channelCard)).toBeNull();
  },
});

/** No channels yet: the empty-state copy points at the create form. */
export const Empty = meta.story({
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('No channels yet. Create one above to get started.'),
    ).toBeInTheDocument();
    await expect(canvas.queryByTestId(TID.channelCard)).toBeNull();
  },
});

/** A valid finance channel and an invalid custom one whose plan was refused. */
export const Populated = meta.story({
  parameters: { apiClient: () => createFakeChannelServer([anonAnalyst, lab]).client },
  args: { onSelectChannel: fn() },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('both channels render with niche and derived EntityStatusBadge', async () => {
      await expect(await canvas.findByText('Anon Analyst')).toBeInTheDocument();
      await expect(canvas.getByText('Lab')).toBeInTheDocument();
      const cards = canvas.getAllByTestId(TID.channelCard);
      const anonCard = cards.find((c) => within(c).queryByText('Anon Analyst'));
      const labCard = cards.find((c) => within(c).queryByText('Lab'));
      await expect(within(anonCard!).getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
      await expect(within(labCard!).getByTestId(TID.entityStatusBadge)).toHaveTextContent('Setup');
    });

    await step('only the valid channel is shown as Ready', async () => {
      await expect(canvas.getAllByText('Ready')).toHaveLength(1);
    });

    await step('clicking a channel name reports that channel id', async () => {
      await userEvent.click(channelButton(canvas, 'Anon Analyst'));
      await expect(args.onSelectChannel).toHaveBeenCalledWith('ch_1');
    });
  },
});

/**
 * [REQ-channel-013.S1] Mixed readiness: `Anon Analyst` is ready with five owner gates and 14
 * outputs, `Lab` is `Setup` ("No outputs" in its popover) and full vibe.
 */
export const PopulatedMixedReadiness = meta.story({
  name: '[REQ-channel-013.S1] Populated mixed readiness',
  parameters: { apiClient: () => createFakeChannelServer([financeChannel(), lab]).client },
  args: { onSelectChannel: fn() },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'both channels render with niche, review, and derived EntityStatusBadge',
      async () => {
        await expect(await canvas.findByText('Anon Analyst')).toBeInTheDocument();
        await expect(canvas.getByText('Lab')).toBeInTheDocument();
        await expect(canvas.getByText('finance')).toBeInTheDocument();
        await expect(canvas.getByText('custom')).toBeInTheDocument();
        await expect(canvas.getByText('Ready')).toBeInTheDocument();
        await expect(canvas.getByText('Setup')).toBeInTheDocument();
        await expect(canvas.getByText('14 outputs')).toBeInTheDocument();
        await expect(canvas.getByText('0 outputs')).toBeInTheDocument();
        await expect(canvas.getByText('5 owner gates')).toBeInTheDocument();
        await expect(canvas.getByText('Full vibe')).toBeInTheDocument();
      },
    );

    await step('N1: only the valid channel is shown as Ready', async () => {
      await expect(canvas.getAllByText('Ready')).toHaveLength(1);
    });

    await step('clicking a channel name reports that channel id', async () => {
      await userEvent.click(channelButton(canvas, 'Anon Analyst'));
      await expect(args.onSelectChannel).toHaveBeenCalledWith('ch_1');
      await expect(args.onSelectChannel).toHaveBeenCalledTimes(1);
    });
  },
});

/** [REQ-channel-013.S1] A producing channel with waiting items shows `Needs you`. */
export const PopulatedProducing = meta.story({
  name: '[REQ-channel-013.S1] Populated producing',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        financeChannel({
          outputPlan: { salvage: 'ai', types: financeOutputs('agent') },
          activity: { producing: true, waitingCount: 2, activeItemsCount: 1 },
        }),
      ]).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'the EntityStatusBadge shows Needs you and review mode is full vibe',
      async () => {
        const badge = await canvas.findByTestId(TID.entityStatusBadge);
        await expect(badge).toHaveTextContent('Needs you');
        await expect(canvas.getByText('Full vibe')).toBeInTheDocument();
        await expect(canvas.queryByText(/owner gate/)).toBeNull();
      },
    );
  },
});

/** [REQ-channel-028.S1] All four derived EntityStatusBadge states on /channels cards. */
export const DerivedStatusBadges = meta.story({
  name: '[REQ-channel-028.S1] Derived status badges on list cards',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        financeChannel({
          id: 'ch_needs',
          name: 'Needs You Channel',
          activity: { producing: true, waitingCount: 2, activeItemsCount: 3 },
        }),
        financeChannel({
          id: 'ch_prod',
          name: 'Producing Channel',
          activity: { producing: true, waitingCount: 0, activeItemsCount: 1 },
        }),
        financeChannel({
          id: 'ch_ready',
          name: 'Ready Channel',
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
        }),
        { ...lab, id: 'ch_setup', name: 'Setup Channel' },
      ]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Needs You Channel')).toBeInTheDocument();
    const cards = canvas.getAllByTestId(TID.channelCard);
    const badgeFor = (name: string) => {
      const card = cards.find((c) => within(c).queryByText(name));
      return within(card!).getAllByTestId(TID.entityStatusBadge);
    };
    await expect(badgeFor('Needs You Channel')).toHaveLength(1);
    await expect(badgeFor('Needs You Channel')[0]).toHaveTextContent('Needs you');
    await expect(badgeFor('Needs You Channel')[0]).toHaveAttribute('data-status', 'needs-you');
    await expect(badgeFor('Producing Channel')[0]).toHaveTextContent('Producing');
    await expect(badgeFor('Producing Channel')[0]).toHaveAttribute('data-status', 'producing');
    await expect(badgeFor('Ready Channel')[0]).toHaveTextContent('Ready');
    await expect(badgeFor('Ready Channel')[0]).toHaveAttribute('data-status', 'ready');
    await expect(badgeFor('Setup Channel')[0]).toHaveTextContent('Setup');
    await expect(badgeFor('Setup Channel')[0]).toHaveAttribute('data-status', 'setup');
  },
});

/** [REQ-channel-028.S2] Setup badge exposes plan refusal on hover, focus, and click. */
export const SetupRefusalPopover = meta.story({
  name: '[REQ-channel-028.S2] Setup badge refusal popover',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => createFakeChannelServer([lab]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const badge = await canvas.findByTestId(TID.entityStatusBadge);
    await expect(badge).toHaveTextContent('Setup');

    await userEvent.hover(badge);
    await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await userEvent.keyboard('{Escape}');

    badge.focus();
    await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await userEvent.keyboard('{Escape}');

    await userEvent.click(badge);
    await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await userEvent.keyboard('{Escape}');
  },
});

/**
 * [REQ-channel-013.S3] The create is held pending: one click sends one request, the button reads
 * `Creating…` and stays disabled while the owner clicks again and presses Enter. The story ends
 * with the write still pending, which is the state the visual layer captures.
 */
const pendingCreateServer = storyServer(() => createFakeChannelServer([]));

export const CreatePendingDisabled = meta.story({
  name: '[REQ-channel-013.S3] Create pending disabled',
  parameters: pendingCreateServer.parameters,
  render: () => (
    <Mounted
      drive={() =>
        pendingCreateServer.drive(async () => {
          await screen.findByText('No channels yet. Create one above to get started.');
          pendingCreateServer.server().hold('create');
          // `fireEvent` flushes synchronously, so the pending state is on screen before the paint.
          fireEvent.change(nameInput(screen), { target: { value: 'Macro Watch' } });
          fireEvent.click(createButton(screen));
          await screen.findByRole('button', { name: 'Creating…' });
        })
      }
    >
      <ChannelsListPage />
    </Mounted>
  ),
  play: async ({ canvasElement, step }) => {
    await pendingCreateServer.settled();
    const canvas = within(canvasElement);
    const server = pendingCreateServer.server();

    await step('the create is pending: Creating… disabled, the toast announces it', async () => {
      await expect(canvas.getByRole('button', { name: 'Creating…' })).toBeDisabled();
      await expect(toastRegion()).toHaveTextContent('Creating channel…');
      await expect(nameInput(canvas)).toHaveValue('Macro Watch');
      await expect(
        canvas.getByText('No channels yet. Create one above to get started.'),
      ).toBeInTheDocument();
    });

    await step('N2: a second click and Enter send no second create', async () => {
      const submit = canvas.getByRole('button', { name: 'Creating…' });
      await userEvent.click(submit);
      await userEvent.click(submit);
      await userEvent.type(nameInput(canvas), '{Enter}');
      await expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
      await expect(canvas.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    });
  },
});

/**
 * [REQ-channel-013.S3] The pending create settles: exactly one channel appears once the server
 * answers. Interaction-only — `CreatePendingDisabled` captures this surface.
 */
const settleCreateServer = storyServer(() => createFakeChannelServer([]));

export const CreatePendingSettles = meta.story({
  name: '[REQ-channel-013.S3] Create pending settles to one channel',
  tags: ['no-visual'],
  parameters: settleCreateServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = settleCreateServer.server();
    await canvas.findByText('No channels yet. Create one above to get started.');
    const hold = server.hold('create');

    await step('the held create is released and the list shows exactly one channel', async () => {
      await userEvent.type(nameInput(canvas), 'Macro Watch');
      await userEvent.click(createButton(canvas));
      await hold.arrived;
      hold.release();
      await expect(await findChannelButton(canvas, 'Macro Watch')).toBeInTheDocument();
      await expect(allChannelButtons(canvas, 'Macro Watch')).toHaveLength(1);
      await expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
      await expect(toastRegion()).toHaveTextContent('Channel created');
    });
  },
});

/** [REQ-channel-013.S2] The owner creates a channel: a toast confirms it and it joins the list. */
export const CreateSuccess = meta.story({
  name: '[REQ-channel-013.S2] Create success',
  tags: ['no-visual'],
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the create form is filled and submitted', async () => {
      await canvas.findByText('No channels yet. Create one above to get started.');
      await userEvent.type(nameInput(canvas), 'Macro Watch');
      await userEvent.selectOptions(nicheSelect(canvas), 'finance');
      await userEvent.type(descriptionInput(canvas), 'Macro data explainers.');
      await userEvent.click(createButton(canvas));
    });

    await step('the toast confirms creation and the new channel is listed', async () => {
      await expect(await screen.findByText('Channel created')).toBeInTheDocument();
      await expect(await findChannelButton(canvas, 'Macro Watch')).toBeInTheDocument();
      await expect(canvas.getByText('Macro data explainers.')).toBeInTheDocument();
      await expect(
        canvas.queryByText('No channels yet. Create one above to get started.'),
      ).toBeNull();
    });
  },
});

/** [REQ-channel-013.S2] The server rejects the create: the toast carries the reason. */
export const CreateErrorToast = meta.story({
  name: '[REQ-channel-013.S2] Create error toast',
  tags: ['no-visual'],
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsList: async () => [],
        channelsCreate: () => Promise.reject(new Error('Network down')),
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the failed create leaves an error toast with the server reason', async () => {
      await canvas.findByText('No channels yet. Create one above to get started.');
      await userEvent.type(nameInput(canvas), 'Macro Watch');
      await userEvent.click(createButton(canvas));
      await waitFor(() =>
        expect(toastRegion()).toHaveTextContent('Create failed: Network down'),
      );
      await expect(toastRegion()).toHaveTextContent('Create failed: Network down');
      await expect(toastRegion()).not.toHaveTextContent('Creating channel…');
      await expect(toastWithStatus(toastRegion(), 'error')).not.toBeNull();
    });

    await step('the form keeps the name so the owner can retry', async () => {
      await expect(nameInput(canvas)).toHaveValue('Macro Watch');
      await expect(createButton(canvas)).toBeEnabled();
    });
  },
});
