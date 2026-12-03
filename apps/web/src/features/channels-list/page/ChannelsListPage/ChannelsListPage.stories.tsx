import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { ChannelDetail, OutputType } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer, type FakeChannelServer } from '../../../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { ChannelsListPage } from './ChannelsListPage';

/**
 * UI & Visual layers (docs/testing-guide.md §6) for REQ-channel-013, REQ-channel-028,
 * REQ-channel-036.S3, and REQ-channel-037: Studio desk `/channels` overview states, `New channel`
 * `Modal` with niche picker cards, and dark-scheme visual parity.
 */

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

/** A finance channel: 14 preset outputs, a valid plan, five review pauses, idle. */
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

const anonAnalyst: ChannelDetail = makeDefaultChannelDetail({
  id: 'ch_1',
  name: 'Anon Analyst',
  description: 'Plain-English breakdowns of public filings.',
});

const lab: ChannelDetail = makeDefaultChannelDetail({
  id: 'ch_2',
  name: 'Lab',
  niche: 'custom',
  description: '',
  outputPlan: { salvage: 'ai', types: [] },
  planValidation: { valid: false, refusal: 'No outputs', problems: [] },
  fieldDefinitions: [],
});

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

function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
  }, []);
  return <>{children}</>;
}

type Scope = Pick<typeof screen, 'getByRole' | 'findByRole' | 'getAllByRole' | 'queryAllByTestId'>;

const nameInput = (scope: Scope) =>
  scope.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name });
const nicheCard = (scope: Scope, label: 'Finance' | 'Custom') => {
  const id = UI.nicheOptionButton(label);
  return scope.getByRole(id.role, { name: id.name });
};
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
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

async function openNewChannelModal(scope: Scope): Promise<HTMLElement> {
  const triggers = scope.getAllByRole(UI.newChannelButton.role, {
    name: UI.newChannelButton.name,
  });
  await userEvent.click(triggers[0]!);
  return screen.findByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name });
}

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

export const Loading = meta.story({
  parameters: {
    apiClient: () => createMockApiClient({ channelsList: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Loading channels…')).toBeInTheDocument();
    await expect(canvas.queryByText('No channels yet')).toBeNull();
  },
});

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

export const Empty = meta.story({
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const empty = await canvas.findByTestId(TID.channelsEmptyState);
    await expect(empty).toHaveTextContent('No channels yet');
    await expect(
      within(empty).getByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name }),
    ).toBeInTheDocument();
    await expect(canvas.queryByTestId(TID.channelCard)).toBeNull();
  },
});

export const Populated = meta.story({
  parameters: { apiClient: () => createFakeChannelServer([anonAnalyst, lab]).client },
  args: { onSelectChannel: fn() },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'both channels render with niche CategoryText and dot EntityStatusBadge',
      async () => {
        await expect(await canvas.findByText('Anon Analyst')).toBeInTheDocument();
        await expect(canvas.getByText('Lab')).toBeInTheDocument();
        const cards = canvas.getAllByTestId(TID.channelCard);
        const anonCard = cards.find((c) => within(c).queryByText('Anon Analyst'));
        const labCard = cards.find((c) => within(c).queryByText('Lab'));
        await expect(within(anonCard!).getByTestId(TID.entityStatusBadge)).toHaveTextContent(
          'Ready',
        );
        await expect(within(labCard!).getByTestId(TID.entityStatusBadge)).toHaveTextContent(
          'Setup',
        );
      },
    );

    await step('only the valid channel is shown as Ready', async () => {
      await expect(canvas.getAllByText('Ready')).toHaveLength(1);
    });

    await step('clicking a channel name reports that channel id', async () => {
      const target = channelButton(canvas, 'Anon Analyst');
      await userEvent.click(target);
      await expect(args.onSelectChannel).toHaveBeenCalledWith('ch_1');
      await userEvent.pointer([{ target }, { target: target.ownerDocument.body }]);
      if (target.ownerDocument.activeElement instanceof HTMLElement) {
        target.ownerDocument.activeElement.blur();
      }
    });
  },
});

export const PopulatedMixedReadiness = meta.story({
  name: '[REQ-channel-013.S1] [REQ-channel-037.S1] Populated mixed readiness',
  parameters: { apiClient: () => createFakeChannelServer([financeChannel(), lab]).client },
  args: { onSelectChannel: fn() },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'header CTA, Studio desk cards, niche CategoryText, review pauses, and dashed New channel card render',
      async () => {
        await expect(await canvas.findByText('Anon Analyst')).toBeInTheDocument();
        await expect(canvas.getByText('Lab')).toBeInTheDocument();
        await expect(
          canvas.getAllByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name }),
        ).toHaveLength(2);
        await expect(
          canvas.queryByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
        ).toBeNull();

        const categories = canvas.getAllByTestId(TID.categoryText);
        await expect(categories.some((el) => /Finance/i.test(el.textContent ?? ''))).toBe(true);
        await expect(categories.some((el) => /Custom/i.test(el.textContent ?? ''))).toBe(true);
        await expect(canvas.getByText('Ready')).toBeInTheDocument();
        await expect(canvas.getByText('Setup')).toBeInTheDocument();
        await expect(canvas.getByText('14 outputs')).toBeInTheDocument();
        await expect(canvas.getByText('0 outputs')).toBeInTheDocument();
        await expect(canvas.getByText('5 review pauses')).toBeInTheDocument();
        await expect(canvas.getByText('No review pauses')).toBeInTheDocument();
        await expect(canvas.queryByText(/owner gates|Full vibe/i)).toBeNull();
      },
    );

    await step('N1: only the valid channel is shown as Ready', async () => {
      await expect(canvas.getAllByText('Ready')).toHaveLength(1);
    });

    await step('clicking a channel name reports that channel id', async () => {
      const target = channelButton(canvas, 'Anon Analyst');
      await userEvent.click(target);
      await expect(args.onSelectChannel).toHaveBeenCalledWith('ch_1');
      await expect(args.onSelectChannel).toHaveBeenCalledTimes(1);
      await userEvent.pointer([{ target }, { target: target.ownerDocument.body }]);
      if (target.ownerDocument.activeElement instanceof HTMLElement) {
        target.ownerDocument.activeElement.blur();
      }
    });
  },
});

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

    await step('the EntityStatusBadge shows Needs you and No review pauses', async () => {
      const badge = await canvas.findByTestId(TID.entityStatusBadge);
      await expect(badge).toHaveTextContent('Needs you');
      await expect(canvas.getByText('No review pauses')).toBeInTheDocument();
      await expect(canvas.queryByText(/owner gate|Full vibe/i)).toBeNull();
    });
  },
});

export const StudioDeskDarkOverview = meta.story({
  name: '[REQ-channel-036.S3] Studio desk dark overview',
  globals: { colorScheme: 'dark' },
  parameters: { apiClient: () => createFakeChannelServer([financeChannel(), lab]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Anon Analyst')).toBeInTheDocument();
    await expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    const cards = canvas.getAllByTestId(TID.channelCard);
    await expect(cards).toHaveLength(2);
  },
});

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

const newModalServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const NewChannelModalOpen = meta.story({
  name: '[REQ-channel-037.S2] New channel Modal with niche picker cards',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
  parameters: newModalServer.parameters,
  render: () => (
    <Mounted
      drive={() =>
        newModalServer.drive(async () => {
          await screen.findByText('Anon Analyst');
          const triggers = screen.getAllByRole(UI.newChannelButton.role, {
            name: UI.newChannelButton.name,
          });
          fireEvent.click(triggers[0]!);
          await screen.findByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name });
        })
      }
    >
      <ChannelsListPage />
    </Mounted>
  ),
  play: async ({ step }) => {
    await newModalServer.settled();
    const modal = within(
      await screen.findByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name }),
    );

    await step(
      'modal opens with Finance pressed, Custom unpressed, and disabled Create',
      async () => {
        await expect(nicheCard(modal, 'Finance')).toHaveAttribute('aria-pressed', 'true');
        await expect(nicheCard(modal, 'Custom')).toHaveAttribute('aria-pressed', 'false');
        await expect(nameInput(modal)).toBeInTheDocument();
        await expect(descriptionInput(modal)).toBeInTheDocument();
        await expect(createButton(modal)).toBeDisabled();
      },
    );
  },
});

const pendingCreateServer = storyServer(() => createFakeChannelServer([]));

export const CreatePendingDisabled = meta.story({
  name: '[REQ-channel-013.S3] Create pending disabled',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
  parameters: pendingCreateServer.parameters,
  render: () => (
    <Mounted
      drive={() =>
        pendingCreateServer.drive(async () => {
          await screen.findByText('No channels yet');
          const triggers = screen.getAllByRole(UI.newChannelButton.role, {
            name: UI.newChannelButton.name,
          });
          fireEvent.click(triggers[0]!);
          const modal = await screen.findByRole(UI.newChannelModal.role, {
            name: UI.newChannelModal.name,
          });
          pendingCreateServer.server().hold('create');
          fireEvent.change(nameInput(within(modal)), { target: { value: 'Macro Watch' } });
          fireEvent.click(createButton(within(modal)));
          await within(modal).findByRole('button', { name: 'Creating…' });
        })
      }
    >
      <ChannelsListPage />
    </Mounted>
  ),
  play: async ({ step }) => {
    await pendingCreateServer.settled();
    const server = pendingCreateServer.server();
    const modal = within(
      await screen.findByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name }),
    );

    await step('the create is pending: Creating… disabled, the toast announces it', async () => {
      await expect(modal.getByRole('button', { name: 'Creating…' })).toBeDisabled();
      await expect(toastRegion()).toHaveTextContent('Creating channel…');
      await expect(nameInput(modal)).toHaveValue('Macro Watch');
    });

    await step('N2: a second click and Enter send no second create', async () => {
      const submit = modal.getByRole('button', { name: 'Creating…' });
      await userEvent.click(submit);
      await userEvent.click(submit);
      await userEvent.type(nameInput(modal), '{Enter}');
      await expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
      await expect(modal.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    });
  },
});

const settleCreateServer = storyServer(() => createFakeChannelServer([]));

export const CreatePendingSettles = meta.story({
  name: '[REQ-channel-013.S3] Create pending settles to one channel',
  tags: ['no-visual'],
  parameters: settleCreateServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = settleCreateServer.server();
    await canvas.findByText('No channels yet');
    const hold = server.hold('create');

    await step('the held create is released and the list shows exactly one channel', async () => {
      const modal = within(await openNewChannelModal(canvas));
      await userEvent.type(nameInput(modal), 'Macro Watch');
      await userEvent.click(createButton(modal));
      await hold.arrived;
      hold.release();
      await expect(await findChannelButton(canvas, 'Macro Watch')).toBeInTheDocument();
      await expect(allChannelButtons(canvas, 'Macro Watch')).toHaveLength(1);
      await expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
      await expect(toastRegion()).toHaveTextContent('Macro Watch created.');
      await expect(toastRegion()).not.toHaveTextContent('Add outputs to finish setup.');
    });
  },
});

export const CreateSuccess = meta.story({
  name: '[REQ-channel-013.S2] Create success',
  tags: ['no-visual'],
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the New channel Modal is opened, filled, and submitted', async () => {
      await canvas.findByText('No channels yet');
      const modal = within(await openNewChannelModal(canvas));
      await userEvent.type(nameInput(modal), 'Macro Watch');
      await userEvent.click(nicheCard(modal, 'Finance'));
      await userEvent.type(descriptionInput(modal), 'Macro data explainers.');
      await userEvent.click(createButton(modal));
    });

    await step(
      'the consequence toast confirms creation and the new channel is listed',
      async () => {
        await waitFor(() => expect(toastRegion()).toHaveTextContent('Macro Watch created.'));
        await expect(toastRegion()).not.toHaveTextContent('Add outputs to finish setup.');
        await expect(await findChannelButton(canvas, 'Macro Watch')).toBeInTheDocument();
        await expect(canvas.getByText('Macro data explainers.')).toBeInTheDocument();
        await expect(canvas.queryByText('No channels yet')).toBeNull();
      },
    );
  },
});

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
      await canvas.findByText('No channels yet');
      const modal = within(await openNewChannelModal(canvas));
      await userEvent.type(nameInput(modal), 'Macro Watch');
      await userEvent.click(createButton(modal));
      await waitFor(() => expect(toastRegion()).toHaveTextContent('Create failed: Network down'));
      await expect(toastRegion()).toHaveTextContent('Create failed: Network down');
      await expect(toastRegion()).not.toHaveTextContent('Creating channel…');
      await expect(toastWithStatus(toastRegion(), 'error')).not.toBeNull();

      await expect(nameInput(modal)).toHaveValue('Macro Watch');
      await expect(createButton(modal)).toBeEnabled();
    });
  },
});
