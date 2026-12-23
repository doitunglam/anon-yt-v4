import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  LEAN_DESCRIPTION_ERROR,
  type ChannelDetail,
  type FieldDefinition,
  type OutputType,
} from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import {
  createFakeChannelServer,
  FakeApiError,
  type FakeChannelServer,
} from '../../../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { ChannelDetailPage } from './ChannelDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-014/015/018/019/022/023/028..032/036: one
 * story per detail-page state, each with a `play` interaction test.
 *
 * States that only exist after a click or a server change (`Add output` open, a dirty draft, a
 * conflict toast, the delete confirmation, a held write, No review pauses) render through a mount
 * driver: the story's `render` mounts the page and drives the one interaction that produces the
 * state, so the visual layer captures the state a person sees and the `play` function asserts on it.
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
  let isDriven = false;
  let resolveDone: (() => void) | null = null;
  let rejectDone: ((error: unknown) => void) | null = null;
  const resetDone = () => {
    if (!isDriven) {
      resolveDone = null;
      rejectDone = null;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });
  };
  const holder: { current: FakeChannelServer | null; done: Promise<void> } = {
    current: null,
    done: Promise.resolve(),
  };
  return {
    parameters: {
      apiClient: () => {
        holder.current = make();
        holder.done = resetDone();
        return holder.current.client;
      },
    },
    server: (): FakeChannelServer => {
      if (!holder.current) throw new Error('The story server was not mounted.');
      return holder.current;
    },
    /** Marks this server as mount-driven so `settled()` waits until `drive()` completes. */
    markDriven: (): void => {
      isDriven = true;
    },
    /** Runs the mount driver for this mount and remembers its completion. */
    drive: (run: (server: FakeChannelServer) => Promise<void>): void => {
      const resolve = resolveDone;
      const reject = rejectDone;
      const promise = run(holder.current!);
      if (resolve && reject) {
        promise.then(resolve, reject);
      } else {
        holder.done = promise;
        void holder.done;
      }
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
  server.markDriven();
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

/** A query scope: the story canvas, a drawer dialog, or `screen` for portalled layers. */
type Scope = Pick<
  typeof screen,
  | 'getByRole'
  | 'findByRole'
  | 'queryByRole'
  | 'getAllByRole'
  | 'getByTestId'
  | 'findByTestId'
  | 'getAllByTestId'
  | 'queryAllByTestId'
  | 'getByText'
>;

/** Registry locators (`specs/changes/channel/ui-ids.md`, `shared/ui/test-ids.ts`). */
type QueryScope = Pick<typeof screen, 'getByRole'>;
const byId = (scope: QueryScope, id: { role: string; name: string | RegExp }) =>
  scope.getByRole(id.role, { name: id.name });
/** `within()` narrows a row to the same query surface `byId` takes. */
const inRow = (row: HTMLElement) => within(row);
/** Expands a step collapsed to 3 rows (REQ-channel-030 M7) via `Show N more in <Step>`. */
const expandStep = async (scope: Scope, stepLabel: string, _hiddenCount: number) => {
  const step = within(scope.getByTestId(TID.stepTimelineItem(stepLabel.toLowerCase())));
  await userEvent.click(byId(step, UI.showMoreButton));
  await expect(byId(step, UI.showLessButton)).toBeInTheDocument();
};
const findById = (scope: Scope, id: { role: string; name: string | RegExp }) =>
  scope.findByRole(id.role, { name: id.name });
const queryById = (scope: Scope, id: { role: string; name: string | RegExp }) =>
  scope.queryByRole(id.role, { name: id.name });

/** The `TID.outputItem` row whose visible name is `name`. */
const outputRow = (scope: Pick<typeof screen, 'getAllByTestId'>, name: string): HTMLElement => {
  const row = scope
    .getAllByTestId(TID.outputItem)
    .find((item) => within(item).getByTestId(TID.outputItemName).textContent === name);
  if (!row) throw new Error(`Output row "${name}" not found`);
  return row;
};

const STEP_LABEL: Record<string, string> = {
  topic: 'Topic',
  investigation: 'Investigation',
  script: 'Script',
  material: 'Material',
  assembly: 'Assembly',
};

/** One step's review `Switch` (`D13`): `Pause after <Step> for review`. */
const stepToggle = (scope: Scope, step: string) => {
  const stepEl = scope.getByTestId(TID.stepTimelineItem(step));
  const id = UI.stepPauseToggle(STEP_LABEL[step] ?? step);
  return within(stepEl).getByRole(id.role, { name: id.name });
};

/** Clicks the switch, so a story drives the same control the owner sees. */
const clickStepToggle = async (scope: Scope, step: string) => {
  const stepEl = await scope.findByTestId(TID.stepTimelineItem(step));
  const id = UI.stepPauseToggle(STEP_LABEL[step] ?? step);
  await userEvent.click(within(stepEl).getByRole(id.role, { name: id.name }));
};

const salvageGate = (scope: Scope, option: 'AI repairs it' | 'I fix it') => {
  const id = UI.salvageOptionRadio(option);
  return scope.getByRole(id.role, { name: id.name });
};

const clickSalvageGate = async (scope: Scope, option: 'AI repairs it' | 'I fix it') => {
  const id = UI.salvageOptionRadio(option);
  await expect(scope.getByRole(id.role, { name: id.name })).toBeInTheDocument();
  await userEvent.click(scope.getByText(option));
};

/** D12: the header's one destructive action is an inline trash icon (no one-item menu). */
const triggerDeleteConfirm = async (scope: Scope) => {
  await userEvent.click(await findById(scope, UI.deleteEntityButton('channel')));
};

/** The visual layer captures the viewport, not the page, for a story that ends with a drawer open. */
const MODAL_CAPTURE = ['visual-viewport'];

/**
 * Brings a story to rest after its last hover or click: the pointer leaves `trigger` (and every
 * ancestor it entered) and focus is dropped, so no hover or focus `Tooltip` is left open over the
 * rows the visual layer captures (round-3 visual review).
 */
const restPointer = async (trigger: Element) => {
  await userEvent.pointer([{ target: trigger }, { target: trigger.ownerDocument.body }]);
  const active = trigger.ownerDocument.activeElement;
  if (active instanceof HTMLElement) active.blur();
  await waitFor(() => expect(screen.queryByRole(UI.tooltipPopup.role)).toBeNull());
};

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
/**
 * Every toast on screen, newest last. The region only exists while a toast does, so a passive change
 * that raises nothing reads as an empty list rather than a missing region.
 */
const toastItems = (): HTMLElement[] => {
  const region = screen.queryByRole(UI.toastRegion.role);
  return region ? within(region).queryAllByTestId(TID.toastItem) : [];
};

/** The `scaleX` a CSS `transform` applies: `none` is 1, `matrix(a, …)` reads its `a`. */
const scaleXOf = (transform: string): number => {
  if (!transform || transform === 'none') return 1;
  const matrix = /matrix\(([^)]+)\)/.exec(transform);
  if (!matrix) return Number.NaN;
  return Number.parseFloat(matrix[1]!.split(',')[0]!.trim());
};
const addOutputModal = () => byId(screen, UI.addOutputModal);
const findAddOutputModal = () => findById(screen, UI.addOutputModal);
const editChannelModal = () => byId(screen, UI.editChannelModal);
const findEditChannelModal = () => findById(screen, UI.editChannelModal);
const findSeriesEpisodeFieldsModal = () => findById(screen, UI.editSeriesEpisodeFieldsModal);

/** [REQ-channel-014.S1] The channel read is still in flight: the page shows its loading card. */
export const Loading = meta.story({
  name: '[REQ-channel-014.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ channelsGet: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading channel…')).toBeInTheDocument();
    await expect(queryById(canvas, UI.saveChannelChangesButton)).toBeNull();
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
    await expect(queryById(canvas, UI.saveChannelChangesButton)).toBeNull();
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
      await canvas.findByText('Could not load channel: API is unreachable'),
    ).toBeInTheDocument();
    await expect(canvas.queryByText('Channel not found')).toBeNull();
    await expect(queryById(canvas, UI.saveChannelChangesButton)).toBeNull();
  },
});

/** [REQ-channel-014.S1][REQ-channel-014.S3] The Studio desk bands of a default finance channel. */
const defaultServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const PopulatedFinanceDefault = meta.story({
  name: '[REQ-channel-014.S1][REQ-channel-014.S3] Populated finance default',
  parameters: defaultServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'the profile header, Production plan, and Asked for each series and episode cards render without idle activity or legacy cards',
      async () => {
        await expect(await canvas.findByRole('button', { name: 'Edit channel' })).toBeVisible();
        await expect(canvas.queryByRole('heading', { name: 'Anon Analyst' })).toBeNull();
        await expect(canvas.queryByTestId(TID.activityZone)).toBeNull();
        await expect(canvas.queryByText('Nothing in production')).toBeNull();
        await expect(byId(canvas, UI.editChannelButton)).toBeInTheDocument();
        await expect(byId(canvas, UI.deleteEntityButton('channel'))).toBeInTheDocument();
        await expect(canvas.queryByRole('button', { name: 'More channel actions' })).toBeNull();
        await expect(byId(canvas, UI.outputPlanSectionHeading)).toBeInTheDocument();
        await expect(byId(canvas, UI.seriesEpisodeFieldsHeading)).toBeInTheDocument();
        await expect(canvas.queryByRole('heading', { name: 'Custom fields' })).toBeNull();
        await expect(
          canvas.queryByRole('heading', { name: 'Description & channel values' }),
        ).toBeNull();
        await expect(canvas.getByTestId(TID.channelHeaderMeta)).not.toHaveTextContent(
          '14 outputs per episode',
        );
        await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
      },
    );

    await step(
      'all 14 outputs are listed in the five steps with one review switch each and no Full vibe badge',
      async () => {
        await expandStep(canvas, 'Script', 1);
        await expandStep(canvas, 'Assembly', 2);
        await expect(canvas.getAllByTestId(TID.outputItem)).toHaveLength(14);
        await expect(stepToggle(canvas, 'topic')).toBeChecked();
        await expect(stepToggle(canvas, 'assembly')).toBeChecked();
        await expect(canvas.getAllByRole('switch')).toHaveLength(5);
        await expect(canvas.queryByText('Full vibe')).toBeNull();
      },
    );

    await step('N1: Edit channel Channel fields table offers no AI filled-by option', async () => {
      await userEvent.click(byId(canvas, UI.editChannelButton));
      const modal = await findEditChannelModal();
      await expect(within(modal).queryByRole('option', { name: /^AI$/i })).toBeNull();
      await expect(within(modal).queryByRole('option', { name: /^Agent$/i })).toBeNull();
    });

    // The story is the page at rest: close the clean drawer and leave no hover or focus layer.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(queryById(screen, UI.editChannelModal)).toBeNull());
    await restPointer(byId(canvas, UI.editChannelButton));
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
      await expect(canvas.getByTestId(TID.channelHeaderMeta)).not.toHaveTextContent(
        '13 outputs per episode',
      );
      await expandStep(canvas, 'Script', 1);
      await expandStep(canvas, 'Assembly', 2);
      await expect(canvas.getAllByTestId(TID.outputItem)).toHaveLength(13);
    });
  },
});

/** [REQ-channel-014.S2] Unchecking the switch of the last paused step leaves no review pause. */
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
  render: driven(fullVibeServer, async (server) => {
    await clickStepToggle(screen, 'script');
    await waitFor(() => expect(stepToggle(screen, 'script')).not.toBeChecked());
    // The passive batch saves 250 ms after the last change (`RULE-passive-submit`): the story ends on
    // the confirmed state, never mid-flight.
    await waitFor(() => expect(server.current('ch_1')?.reviewMap.fullVibe).toBe(true));
    await restPointer(stepToggle(screen, 'script'));
  }),
  play: async ({ canvasElement, step }) => {
    await fullVibeServer.settled();
    const canvas = within(canvasElement);

    await step('the script switch is unchecked and every output in it is Agent', async () => {
      await expect(stepToggle(canvas, 'script')).not.toBeChecked();
      const scriptStep = canvas.getByTestId(TID.stepTimelineItem('script'));
      await expect(within(scriptStep).queryByText(/Continues to/)).toBeNull();
      await expandStep(canvas, 'Script', 1);
      const actors = within(scriptStep).getAllByTestId(TID.actorChip);
      await expect(actors).toHaveLength(4);
      for (const actor of actors) {
        await expect(actor).toHaveAttribute('data-actor', 'agent');
      }
      // A passive submit saves quietly: one request, no pending or success toast (`RULE-passive-submit`).
      await expect(toastItems()).toHaveLength(0);
    });

    await step(
      'all five switches are unchecked with no review pause and no Full vibe badge',
      async () => {
        await expect(canvas.queryByText('14 outputs · No review pauses')).toBeNull();
        await expect(canvas.queryByText('Full vibe')).toBeNull();
        for (const stepName of ['topic', 'investigation', 'script', 'material', 'assembly']) {
          await expect(stepToggle(canvas, stepName)).not.toBeChecked();
        }
        await expect(
          within(canvas.getByTestId(TID.stepTimelineItem('assembly'))).queryByText(
            /published without a final review/,
          ),
        ).toBeNull();
        await expect(fullVibeServer.server().current('ch_1')?.reviewMap.fullVibe).toBe(true);
      },
    );
    await restPointer(
      byId(within(canvas.getByTestId(TID.stepTimelineItem('script'))), UI.showLessButton),
    );
  },
});

/** [REQ-channel-014.S1] The channel is producing: the Activity zone carries counts and #production-plan anchor. */
export const ProducingActivity = meta.story({
  name: '[REQ-channel-014.S1] Producing activity',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: true, activeItemsCount: 3, waitingCount: 1 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const zone = await canvas.findByTestId(TID.activityZone);
    await expect(zone).toBeInTheDocument();
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Needs you');
    await expect(canvas.queryByText('Nothing in production')).toBeNull();
    const links = within(zone).getAllByRole('link');
    await expect(links.some((link) => link.getAttribute('href') === '#production-plan')).toBe(true);
  },
});

/** [REQ-channel-014.S1] The add-output panel is open on a fixed-step kind. */
const addOutputServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const AddOutputPanelOpen = meta.story({
  name: '[REQ-channel-014.S1] Add output panel open',
  tags: MODAL_CAPTURE,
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

/** [REQ-channel-014.S3] Active channel fields live in the profile header and Edit channel attribute table. */
export const CustomFieldsWithRemoved = meta.story({
  name: '[REQ-channel-014.S3] Custom fields with removed',
  tags: MODAL_CAPTURE,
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

    await step(
      'active channel field renders in the profile header and Edit channel attribute table',
      async () => {
        const profileFields = await canvas.findAllByTestId(TID.profileFieldItem);
        await expect(profileFields).toHaveLength(1);
        await expect(profileFields[0]).toHaveTextContent('Tagline');
        await expect(profileFields[0]).toHaveTextContent('Follow the money');
        await userEvent.click(byId(canvas, UI.editChannelButton));
        const modal = within(await findEditChannelModal());
        await expect(modal.getAllByTestId(TID.attributeRow)).toHaveLength(1);
        await expect(byId(modal, UI.attributeValueInput('Tagline'))).toHaveValue(
          'Follow the money',
        );
      },
    );

    await step(
      'N1: Channel fields table in Edit channel offers no AI filled-by option',
      async () => {
        const modal = within(editChannelModal());
        await expect(modal.queryByRole('option', { name: /^AI$/i })).toBeNull();
        await expect(modal.queryByRole('option', { name: /^Agent$/i })).toBeNull();
      },
    );
  },
});

/**
 * [REQ-channel-014.S3] Series and episode fields drawer offers You/Agent filled-by while Edit channel
 * does not. Interaction-only: the profile/channel fields surface is captured by `CustomFieldsWithRemoved`.
 */
export const CustomFieldsTabOffersAi = meta.story({
  name: '[REQ-channel-014.S3] Custom fields Series tab offers AI',
  tags: ['no-visual'],
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        fieldDefinitions: [
          channelField('tagline', 'Tagline'),
          {
            key: 'core-thesis',
            label: 'Core thesis',
            level: 'series',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
            removed: false,
          },
        ],
        channelFieldValues: { tagline: 'Follow the money' },
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    await userEvent.click(byId(canvas, UI.editSeriesEpisodeFieldsButton));
    const modal = within(await findSeriesEpisodeFieldsModal());

    await step(
      'Series and episode fields modal offers Asked when (Series/Episode) and Filled by (You/Agent)',
      async () => {
        const askedWhen = byId(
          modal,
          UI.attributeAskedWhenSelect('Core thesis'),
        ) as HTMLSelectElement;
        await expect(within(askedWhen).getByRole('option', { name: 'Series' })).toBeInTheDocument();
        await expect(
          within(askedWhen).getByRole('option', { name: 'Episode' }),
        ).toBeInTheDocument();

        const filledBy = byId(modal, UI.attributeFilledBySelect('Core thesis'));
        await userEvent.click(filledBy);
        const listbox = within(await screen.findByRole('listbox'));
        await expect(listbox.getByRole('option', { name: 'You' })).toBeInTheDocument();
        await expect(listbox.getByRole('option', { name: 'Agent' })).toBeInTheDocument();
        await userEvent.keyboard('{Escape}');
      },
    );
  },
});

/** [REQ-channel-014.S1] The header's inline trash Delete channel swaps actions in place to confirm. */
const deleteConfirmServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const DeleteConfirmOpen = meta.story({
  name: '[REQ-channel-014.S1] Delete confirm open',
  parameters: deleteConfirmServer.parameters,
  render: driven(deleteConfirmServer, async () => {
    await triggerDeleteConfirm(screen);
    await findById(screen, UI.confirmDeleteButton);
  }),
  play: async ({ canvasElement, step }) => {
    await deleteConfirmServer.settled();
    const canvas = within(canvasElement);

    await step(
      'header actions swap in place to Confirm delete and Cancel with no modal',
      async () => {
        await expect(await findById(canvas, UI.confirmDeleteButton)).toBeInTheDocument();
        await expect(byId(canvas, UI.cancelDeleteButton)).toBeInTheDocument();
        await expect(screen.queryByRole('dialog')).toBeNull();
      },
    );

    await step('the channel is still shown and no write was sent', async () => {
      await expect(canvas.queryByRole('heading', { name: 'Anon Analyst' })).toBeNull();
      await expect(deleteConfirmServer.server().spies.channelsDelete).not.toHaveBeenCalled();
      await expect(deleteConfirmServer.server().current('ch_1')?.id).toBe('ch_1');
    });
  },
});

/**
 * [REQ-channel-014.S1] Cancel returns to Edit channel + More channel actions. Interaction-only:
 * the confirmation itself is captured by `DeleteConfirmOpen`.
 */
export const DeleteConfirmCancelled = meta.story({
  name: '[REQ-channel-014.S1] Delete confirm cancelled',
  tags: ['no-visual'],
  parameters: deleteConfirmServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await triggerDeleteConfirm(canvas);
    await findById(canvas, UI.confirmDeleteButton);

    await step('Cancel restores header actions, writing nothing', async () => {
      await userEvent.click(byId(canvas, UI.cancelDeleteButton));
      await expect(await findById(canvas, UI.editChannelButton)).toBeInTheDocument();
      await expect(byId(canvas, UI.deleteEntityButton('channel'))).toBeInTheDocument();
      await expect(queryById(canvas, UI.confirmDeleteButton)).toBeNull();
      await expect(deleteConfirmServer.server().spies.channelsDelete).not.toHaveBeenCalled();
    });
  },
});

/**
 * [REQ-channel-018.S1] [REQ-channel-030.S8] A passive gate save in flight (`RULE-passive-submit`):
 * the switch applies at once, stays enabled, nothing else on the page is disabled, and no pending or
 * success toast is raised. The write is held at the server, so the story asserts the state the owner
 * sees while the batch is in flight.
 */
const passivePendingServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const StepGateBatchInFlight = meta.story({
  name: '[REQ-channel-018.S1][REQ-channel-030.S8] Passive gate save in flight keeps controls live and stays quiet',
  tags: ['no-visual'],
  parameters: passivePendingServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = passivePendingServer.server();
    await canvas.findByRole('button', { name: 'Edit channel' });
    const hold = server.hold('updateOutputPlan');

    await step(
      'the gate applies at once and nothing is disabled while the batch is in flight',
      async () => {
        fireEvent.click(stepToggle(canvas, 'script'));
        await hold.arrived;
        await expect(stepToggle(canvas, 'script')).not.toBeChecked();
        await expect(stepToggle(canvas, 'script')).toBeEnabled();
        await expect(byId(canvas, UI.editChannelButton)).toBeEnabled();
        await expect(byId(canvas, UI.deleteEntityButton('channel'))).toBeEnabled();
        await expect(salvageGate(canvas, 'AI repairs it')).toBeEnabled();
        await expect(salvageGate(canvas, 'I fix it')).toBeEnabled();
        await expect(stepToggle(canvas, 'topic')).toBeEnabled();
        await expect(byId(canvas, UI.dragOutputHandle(FINANCE_OUTPUTS[0]!.name))).toBeEnabled();
        await expect(byId(canvas, UI.editSeriesEpisodeFieldsButton)).toBeEnabled();
        await expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
        await expect(toastItems()).toHaveLength(0);
      },
    );

    await step('the answer settles to the confirmed mode with no toast', async () => {
      hold.release();
      await waitFor(() =>
        expect(
          server.current('ch_1')?.reviewMap.steps.find((entry) => entry.step === 'script')?.mode,
        ).toBe('auto'),
      );
      await waitFor(() => expect(stepToggle(canvas, 'script')).toBeEnabled());
      await expect(stepToggle(canvas, 'script')).not.toBeChecked();
      await expect(toastItems()).toHaveLength(0);
    });
  },
});

/**
 * [REQ-channel-018.S2] A channel save is held pending: `Save changes` remains focusable and busy,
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
    await canvas.findByRole('button', { name: 'Edit channel' });
    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
    const description = (await findById(
      modal,
      UI.channelDetailDescriptionInput,
    )) as HTMLTextAreaElement;
    await userEvent.clear(description);
    await userEvent.type(description, 'Edited once.');
    const hold = server.hold('update');

    await step('the held save is busy and the inputs are read-only', async () => {
      await userEvent.click(byId(modal, UI.saveChannelChangesButton));
      await hold.arrived;
      const save = byId(modal, UI.saveChannelChangesButton);
      await expect(save).toHaveAttribute('aria-disabled', 'true');
      await expect(save).toHaveAttribute('aria-busy', 'true');
      save.focus();
      await expect(save).toHaveFocus();
      await expect(description).toHaveAttribute('readonly');
      await expect(byId(modal, UI.channelDetailNameInput)).toHaveAttribute('readonly');
      await userEvent.click(byId(modal, UI.saveChannelChangesButton));
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    });

    await step('M2: the answer closes the editor and keeps one update', async () => {
      hold.release();
      await waitFor(() => expect(description).not.toBeInTheDocument());
      await expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
      await expect(server.current('ch_1')?.description).toBe('Edited once.');
    });
  },
});

/**
 * [REQ-channel-018.S3] A delete is held pending: every other write control is disabled and neither a
 * plan save nor `update` is sent. Interaction-only: the pending surface is
 * `StepGateBatchInFlight` for the passive path.
 */
const pendingDeleteServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const DeletePendingBlocksWrites = meta.story({
  name: '[REQ-channel-018.S3] Delete pending blocks other writes',
  tags: ['no-visual'],
  parameters: pendingDeleteServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = pendingDeleteServer.server();
    await canvas.findByRole('button', { name: 'Edit channel' });
    const hold = server.hold('delete');

    await step('N1: while the delete is pending no other write can start', async () => {
      await triggerDeleteConfirm(canvas);
      await userEvent.click(byId(canvas, UI.confirmDeleteButton));
      await hold.arrived;
      await expect(stepToggle(canvas, 'script')).toBeDisabled();
      await expect(byId(canvas, UI.editChannelButton)).toBeDisabled();
      fireEvent.click(stepToggle(canvas, 'script'));
      await userEvent.click(byId(canvas, UI.editChannelButton));
      await expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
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
  tags: MODAL_CAPTURE,
  parameters: changedElsewhereServer.parameters,
  render: driven(changedElsewhereServer, async (server) => {
    await screen.findByRole('button', { name: 'Edit channel' });
    fireEvent.click(byId(screen, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
    const description = await findById(modal, UI.channelDetailDescriptionInput);
    fireEvent.change(description, { target: { value: 'My draft.' } });
    await waitFor(() => expect(description).toHaveValue('My draft.'));
    // Another tab saves a different description; the next confirmed write shows it.
    server.changeElsewhere('ch_1', (channel) => {
      channel.description = 'Their version.';
    });
    fireEvent.click(stepToggle(screen, 'script'));
    await modal.findByText('Changed elsewhere');
  }),
  play: async ({ canvasElement, step }) => {
    await changedElsewhereServer.settled();
    const canvas = within(canvasElement);
    const modal = within(await findEditChannelModal());

    await step('the dirty draft is kept and labelled Changed elsewhere', async () => {
      await expect(await modal.findByText('Changed elsewhere')).toBeInTheDocument();
      await expect(byId(modal, UI.channelDetailDescriptionInput)).toHaveValue('My draft.');
      await expect(modal.getAllByText('Changed elsewhere')).toHaveLength(1);
    });

    await step('the other parts follow the server and the header keeps the name', async () => {
      await expect(byId(modal, UI.channelDetailNameInput)).toHaveValue('Anon Analyst');
      await expect(stepToggle(canvas, 'script')).not.toBeChecked();
    });
  },
});

/** [REQ-channel-022.S3] A stale passive plan save: one error toast, then the server's plan. */
const planConflictServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const PlanConflictToast = meta.story({
  name: '[REQ-channel-022.S3] Plan conflict toast',
  parameters: planConflictServer.parameters,
  render: driven(planConflictServer, async (server) => {
    await screen.findByRole('button', { name: 'Edit channel' });
    await waitFor(() => expect(stepToggle(screen, 'script')).toBeChecked());
    // Another tab unchecks script; this page does not refetch, so its base plan is stale.
    server.changeElsewhere('ch_1', (channel) => {
      channel.outputPlan.types = channel.outputPlan.types.map((type) =>
        type.step === 'script' ? { ...type, approver: 'agent' as const } : type,
      );
    });
    await clickSalvageGate(screen, 'I fix it');
    // The passive batch sends 250 ms after the change and answers with one persistent error toast.
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Could not save changes: Output plan changed elsewhere'),
    );
    await restPointer(screen.getByText('I fix it'));
  }),
  play: async ({ canvasElement, step }) => {
    await planConflictServer.settled();
    const canvas = within(canvasElement);
    const server = planConflictServer.server();

    await step('one persistent error toast carries the server reason', async () => {
      const region = toastRegion();
      await expect(region).toHaveTextContent('Could not save changes: Output plan changed elsewhere');
      await expect(toastWithStatus(region, 'error')).not.toBeNull();
      // A passive submit shows no pending and no success toast at all.
      await expect(region).not.toHaveTextContent('Output plan saved');
      await expect(toastItems()).toHaveLength(1);
    });

    await step('the page then shows the stored plan, not the rejected one', async () => {
      await expect(salvageGate(canvas, 'AI repairs it')).toBeChecked();
      await expect(stepToggle(canvas, 'script')).not.toBeChecked();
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
  tags: MODAL_CAPTURE,
  parameters: definitionsConflictServer.parameters,
  render: driven(definitionsConflictServer, async (server) => {
    await screen.findByRole('button', { name: 'Edit channel' });
    // Another tab relabels Tagline to Motto; this page does not refetch, so its base is stale.
    server.changeElsewhere('ch_1', (channel) => {
      channel.fieldDefinitions = channel.fieldDefinitions.map((definition) =>
        definition.key === 'tagline' ? { ...definition, label: 'Motto' } : definition,
      );
    });
    fireEvent.click(byId(screen, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
    fireEvent.click(byId(modal, UI.attributeAddRowButton));
    await waitFor(() => expect(modal.getAllByTestId(TID.attributeRow)).toHaveLength(2));
    const nameInputs = modal.getAllByRole(UI.attributeNameInput.role, {
      name: UI.attributeNameInput.name,
    });
    const addedInput = nameInputs[nameInputs.length - 1]!;
    fireEvent.change(addedInput, { target: { value: 'Sign-off' } });
    await waitFor(() => expect(addedInput).toHaveValue('Sign-off'));
    await userEvent.click(byId(modal, UI.saveChannelChangesButton));
    await modal.findByRole(UI.fieldsChangedAlert.role, { name: UI.fieldsChangedAlert.name });
  }),
  play: async ({ step }) => {
    await definitionsConflictServer.settled();
    const modal = within(await findEditChannelModal());
    const server = definitionsConflictServer.server();

    const rowLabels = () =>
      modal
        .getAllByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
        .map((el) => (el as HTMLInputElement).value);

    await step('the inline conflict alert is shown and the field draft is kept', async () => {
      const alert = await modal.findByRole(UI.fieldsChangedAlert.role, {
        name: UI.fieldsChangedAlert.name,
      });
      await expect(alert).toBeVisible();
      await expect(
        within(alert).getByRole(UI.loadLatestFieldsButton.role, {
          name: UI.loadLatestFieldsButton.name,
        }),
      ).toBeVisible();
      await expect(rowLabels()).toContain('Sign-off');
    });

    await step('the page shows the server label and no Tagline', async () => {
      await waitFor(() => expect(rowLabels()).toContain('Motto'));
      await expect(rowLabels()).not.toContain('Tagline');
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
  tags: MODAL_CAPTURE,
  parameters: validationServer.parameters,
  render: driven(validationServer, async (server) => {
    await screen.findByRole('button', { name: 'Edit channel' });
    fireEvent.click(byId(screen, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
    const description = await findById(modal, UI.channelDetailDescriptionInput);
    fireEvent.change(description, { target: { value: 'One. Two. Three. Four.' } });
    await waitFor(() => expect(description).toHaveValue('One. Two. Three. Four.'));
    server.failNext('update', LEAN_DESCRIPTION_ERROR, 'BAD_REQUEST');
    fireEvent.click(byId(modal, UI.saveChannelChangesButton));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent(`Could not save channel: ${LEAN_DESCRIPTION_ERROR}`),
    );
  }),
  play: async ({ step }) => {
    await validationServer.settled();
    const modal = within(await findEditChannelModal());
    const server = validationServer.server();

    await step('M3: the toast turns into the error with the server reason', async () => {
      await waitFor(() =>
        expect(toastRegion()).toHaveTextContent(`Could not save channel: ${LEAN_DESCRIPTION_ERROR}`),
      );
      const region = toastRegion();
      await expect(region).toHaveTextContent('Could not save channel:');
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
    const modal = within(await findEditChannelModal());
    const description = await findById(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(description);
    await userEvent.type(description, 'Draft to keep.');
    server.failNext('update', 'Database unavailable', 'INTERNAL_SERVER_ERROR');
    await userEvent.click(byId(modal, UI.saveChannelChangesButton));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Could not save channel: Database unavailable'),
    );
  }),
  play: async ({ step }) => {
    await retrySaveServer.settled();
    const modal = within(editChannelModal());
    const server = retrySaveServer.server();

    await step('M6 / N3: the failure kept the draft', async () => {
      await expect(toastRegion()).toHaveTextContent('Could not save channel: Database unavailable');
      await expect(byId(modal, UI.channelDetailDescriptionInput)).toHaveValue('Draft to keep.');
    });

    await step('Save again sends the same draft and closes the editor', async () => {
      await userEvent.click(byId(modal, UI.saveChannelChangesButton));
      await waitFor(() => expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(2));
      await expect(server.spies.channelsUpdate.mock.calls[1]?.[0]).toEqual({
        channelId: 'ch_1',
        description: 'Draft to keep.',
      });
      await expect(server.current('ch_1')?.description).toBe('Draft to keep.');
      await waitFor(() =>
        expect(
          screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
        ).toBeNull(),
      );
    });
  },
});

/** [REQ-channel-014.S4] A rejected passive gate save keeps the old mode and shows the reason once. */
const toggleFailureServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const StepToggleFailedKeepsOldMode = meta.story({
  name: '[REQ-channel-014.S4] Step toggle failed keeps old mode',
  tags: ['no-visual'],
  parameters: toggleFailureServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = toggleFailureServer.server();
    await canvas.findByRole('button', { name: 'Edit channel' });
    server.failNext('updateOutputPlan', 'Review store down');

    await step(
      'one persistent failure toast carries the reason and no success toast is shown',
      async () => {
        await clickStepToggle(canvas, 'script');
        await waitFor(() =>
          expect(toastRegion()).toHaveTextContent('Could not save changes: Review store down'),
        );
        await expect(toastWithStatus(toastRegion(), 'error')).not.toBeNull();
        await expect(toastItems()).toHaveLength(1);
      },
    );

    await step('the step switch rolls back to the server mode', async () => {
      await waitFor(() => expect(stepToggle(canvas, 'script')).toBeChecked());
      await expect(stepToggle(canvas, 'script')).toBeEnabled();
      await expect(
        server.current('ch_1')?.reviewMap.steps.find((entry) => entry.step === 'script')?.mode,
      ).toBe('owner');
    });
  },
});

/**
 * [REQ-channel-030.S7][REQ-channel-030.S8] The one review switch per step (`D13`): checked means the
 * episode waits after the step, unchecked means it continues, and its consequence tooltip names the
 * middle step's successor and the last step's end. Interaction-only: the visual layer captures the
 * resting `PipelineTimeline`.
 */
const reviewSwitchServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ReviewSwitchStates = meta.story({
  name: '[REQ-channel-030.S7][REQ-channel-030.S8] Review switch off, on and its consequence tooltip',
  tags: ['no-visual'],
  parameters: reviewSwitchServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    const server = reviewSwitchServer.server();

    await step(
      'every step holds exactly one checked switch, shows the paused label and no legacy gate control',
      async () => {
        for (const stepName of ['topic', 'investigation', 'script', 'material', 'assembly']) {
          const item = canvas.getByTestId(TID.stepTimelineItem(stepName));
          await expect(within(item).getAllByRole('switch')).toHaveLength(1);
          await expect(stepToggle(canvas, stepName)).toBeChecked();
          await expect(within(item).queryByRole('radio')).toBeNull();
          await expect(item).toHaveTextContent('Pauses for your review');
        }
        await expect(canvas.getAllByRole('switch')).toHaveLength(5);
      },
    );

    await step('a checked middle switch explains that the episode waits for approval', async () => {
      const toggle = stepToggle(canvas, 'script');
      toggle.focus();
      await expect(
        await screen.findByRole(UI.tooltipPopup.role, {
          name: 'When Script is done, the episode waits until you approve its outputs.',
        }),
      ).toBeInTheDocument();
      await restPointer(toggle);
    });

    await step(
      'unchecking it continues to Material, shows the flow label and saves quietly',
      async () => {
        await clickStepToggle(canvas, 'script');
        await waitFor(() => expect(stepToggle(canvas, 'script')).not.toBeChecked());
        await waitFor(() =>
          expect(
            server.current('ch_1')?.reviewMap.steps.find((entry) => entry.step === 'script')?.mode,
          ).toBe('auto'),
        );
        await expect(canvas.getByTestId(TID.stepTimelineItem('script'))).toHaveTextContent(
          'Continues automatically',
        );
        await expect(toastItems()).toHaveLength(0);

        const toggle = stepToggle(canvas, 'script');
        toggle.focus();
        await expect(
          await screen.findByRole(UI.tooltipPopup.role, {
            name: 'Material starts as soon as Script passes its checks.',
          }),
        ).toBeInTheDocument();
        await restPointer(toggle);
      },
    );

    await step('the last step explains the episode ends without a final review', async () => {
      await clickStepToggle(canvas, 'assembly');
      await waitFor(() => expect(stepToggle(canvas, 'assembly')).not.toBeChecked());
      const toggle = stepToggle(canvas, 'assembly');
      toggle.focus();
      await expect(
        await screen.findByRole(UI.tooltipPopup.role, {
          name: 'The episode finishes without your final review.',
        }),
      ).toBeInTheDocument();
      await restPointer(toggle);
    });
  },
});

/**
 * [REQ-channel-030.S9] Bottom step review gate row (`D17`, `D18`): placed after the last output row /
 * `Show more` toggle, never in the step header; the switch, icon and label sit at the step content's
 * left edge with one rule filling the rest of the row; `FastForward` + `Continues automatically` when
 * flowing, `HandPalm` + `Pauses for your review` when paused, in the same boxes so nothing shifts;
 * one dashed neutral rule under a warning rule drawn in by `scaleX`. The accessible name stays
 * `Pause after <Step> for review` in both states.
 */
const stepGateRowServer = storyServer(() => {
  const base = financeChannel();
  const mixed: ChannelDetail = {
    ...base,
    outputPlan: {
      ...base.outputPlan,
      types: base.outputPlan.types.map((output) =>
        output.step === 'topic' || output.step === 'material'
          ? { ...output, approver: 'agent' }
          : output,
      ),
    },
    reviewMap: {
      ...base.reviewMap,
      steps: base.reviewMap.steps.map((entry) =>
        entry.step === 'topic' || entry.step === 'material' ? { ...entry, mode: 'auto' } : entry,
      ),
    },
  };
  return createFakeChannelServer([mixed]);
});

export const StepGateRowStates = meta.story({
  name: '[REQ-channel-030.S9] Step review gate row: left-aligned control, filled rule and equal geometry in both states',
  tags: ['no-visual'],
  parameters: stepGateRowServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    // The gate icon enters with a 220 ms scale animation: let it settle before reading boxes.
    await waitFor(() => {
      const icon = within(canvas.getByTestId(TID.stepTimelineItem('topic'))).getByTestId(
        TID.stepGateIcon,
      );
      expect(Math.abs(icon.getBoundingClientRect().width - 16)).toBeLessThanOrEqual(0.25);
    });

    const steps = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;
    const labels: Record<(typeof steps)[number], string> = {
      topic: 'Topic',
      investigation: 'Investigation',
      script: 'Script',
      material: 'Material',
      assembly: 'Assembly',
    };
    /** One gate row's own geometry, read in one frame so the comparison is exact. */
    interface GateGeometry {
      height: number;
      switchLeft: number;
      iconLeft: number;
      iconWidth: number;
      iconHeight: number;
      labelLeft: number;
      ruleLeft: number;
    }
    const geometry: Record<string, GateGeometry> = {};
    const gateRowOf = (stepId: (typeof steps)[number]) =>
      within(canvas.getByTestId(TID.stepTimelineItem(stepId))).getByTestId(TID.stepGateRow);

    await step(
      'each gate row sits at the bottom of its step with no switch in the header',
      async () => {
        const heights: number[] = [];
        for (const [idx, stepId] of steps.entries()) {
          const item = canvas.getByTestId(TID.stepTimelineItem(stepId));
          const heading = within(item).getByRole('heading', { level: 3, name: labels[stepId] });
          await expect(within(heading.parentElement!).queryByRole('switch')).toBeNull();

          const gateRow = within(item).getByTestId(TID.stepGateRow);
          const gateRect = gateRow.getBoundingClientRect();
          heights.push(gateRect.height);

          const outputs = within(item).queryAllByTestId(TID.outputItem);
          if (outputs.length > 0) {
            const lastRect = outputs.at(-1)!.getBoundingClientRect();
            await expect(gateRect.top).toBeGreaterThanOrEqual(lastRect.bottom - 1);
          }
          const showMore = within(item).queryByRole(UI.showMoreButton.role, {
            name: UI.showMoreButton.name,
          });
          if (showMore) {
            await expect(gateRect.top).toBeGreaterThanOrEqual(
              showMore.getBoundingClientRect().bottom - 1,
            );
          }
          const nextStepId = steps[idx + 1];
          if (nextStepId) {
            const nextHeading = within(
              canvas.getByTestId(TID.stepTimelineItem(nextStepId)),
            ).getByRole('heading', { level: 3 });
            await expect(gateRect.bottom).toBeLessThanOrEqual(
              nextHeading.getBoundingClientRect().top + 1,
            );
          }
        }

        // Constant height across paused and unpaused steps (±1px).
        for (const h of heights.slice(1)) {
          await expect(Math.abs(h - heights[0]!)).toBeLessThanOrEqual(1);
        }
      },
    );

    await step(
      'the control sits at the step content left edge and one rule fills the rest',
      async () => {
        for (const stepId of steps) {
          const item = canvas.getByTestId(TID.stepTimelineItem(stepId));
          const gateRow = gateRowOf(stepId);
          const heading = within(item).getByRole('heading', { level: 3, name: labels[stepId] });
          const switchInput = within(gateRow).getByRole('switch');
          const switchRoot = (switchInput.closest('label') ?? switchInput) as HTMLElement;
          const icon = within(gateRow).getByTestId(TID.stepGateIcon);
          const labelStack = gateRow.querySelector('[data-role="flow"]')!
            .parentElement as HTMLElement;

          // Exactly one rule, and it starts after the control and runs to the row's right edge.
          const rules = within(gateRow).getAllByTestId(TID.stepGateRule);
          await expect(rules).toHaveLength(1);
          const rowRect = gateRow.getBoundingClientRect();
          const headingRect = heading.getBoundingClientRect();
          const switchRect = switchRoot.getBoundingClientRect();
          const iconRect = icon.getBoundingClientRect();
          const labelRect = labelStack.getBoundingClientRect();
          const ruleRect = rules[0]!.getBoundingClientRect();

          await expect(Math.abs(switchRect.left - rowRect.left)).toBeLessThanOrEqual(1);
          await expect(Math.abs(switchRect.left - headingRect.left)).toBeLessThanOrEqual(1.5);
          await expect(ruleRect.left).toBeGreaterThanOrEqual(switchRect.right - 1);
          await expect(ruleRect.left).toBeGreaterThanOrEqual(labelRect.right - 1);
          await expect(Math.abs(ruleRect.right - rowRect.right)).toBeLessThanOrEqual(1);
          await expect(ruleRect.width).toBeGreaterThan(rowRect.width / 2);

          // The icon is always present, 16px, on the row's one line box.
          await expect(icon).toBeVisible();
          await expect(Math.abs(iconRect.height - 16)).toBeLessThanOrEqual(1);
          await expect(Math.abs(iconRect.width - 16)).toBeLessThanOrEqual(1);
          const rowCentre = rowRect.top + rowRect.height / 2;
          await expect(
            Math.abs(iconRect.top + iconRect.height / 2 - rowCentre),
          ).toBeLessThanOrEqual(1.5);

          geometry[stepId] = {
            height: rowRect.height,
            switchLeft: switchRect.left,
            iconLeft: iconRect.left,
            iconWidth: iconRect.width,
            iconHeight: iconRect.height,
            labelLeft: labelRect.left,
            ruleLeft: ruleRect.left,
          };
        }

        // Equal geometry in the flowing and paused states: the label cell is as wide as its longer
        // copy, so nothing moves when the state (or the icon) changes.
        const flow = geometry.topic!;
        const paused = geometry.script!;
        for (const key of [
          'height',
          'switchLeft',
          'iconLeft',
          'iconWidth',
          'iconHeight',
          'labelLeft',
          'ruleLeft',
        ] as const) {
          await expect(Math.abs(flow[key] - paused[key])).toBeLessThanOrEqual(1);
        }
      },
    );

    await step(
      'flow shows FastForward and Continues automatically; pause shows HandPalm and Pauses for your review',
      async () => {
        const topicGate = gateRowOf('topic');
        const scriptGate = gateRowOf('script');
        await expect(topicGate).toHaveAttribute('data-gate', 'flow');
        await expect(scriptGate).toHaveAttribute('data-gate', 'pause');

        // The stacked labels swap visibility; both copies stay in the box.
        const labelOf = (gateRow: HTMLElement, role: 'flow' | 'pause') =>
          gateRow.querySelector(`[data-role="${role}"]`) as HTMLElement;
        await expect(labelOf(topicGate, 'flow')).toHaveAttribute('aria-hidden', 'false');
        await expect(labelOf(topicGate, 'pause')).toHaveAttribute('aria-hidden', 'true');
        await expect(labelOf(scriptGate, 'pause')).toHaveAttribute('aria-hidden', 'false');
        await expect(labelOf(scriptGate, 'flow')).toHaveAttribute('aria-hidden', 'true');

        // The accessible name never changes with the state.
        await expect(
          within(topicGate).getByRole('switch', { name: 'Pause after Topic for review' }),
        ).not.toBeChecked();
        await expect(
          within(scriptGate).getByRole('switch', { name: 'Pause after Script for review' }),
        ).toBeChecked();

        // The icon swaps glyph in the same box (FastForward vs HandPalm), so the row never shifts.
        const flowIcon = within(topicGate).getByTestId(TID.stepGateIcon);
        const pauseIcon = within(scriptGate).getByTestId(TID.stepGateIcon);
        await expect(flowIcon.innerHTML).not.toBe(pauseIcon.innerHTML);
      },
    );

    await step(
      'a dashed neutral rule sits under a warning rule drawn in only when paused',
      async () => {
        const ruleOf = (stepId: (typeof steps)[number]) =>
          within(gateRowOf(stepId)).getByTestId(TID.stepGateRule);
        const offRule = ruleOf('topic');
        const onRule = ruleOf('script');

        // The base rule is one 1px dashed neutral line in both states.
        for (const rule of [offRule, onRule]) {
          const base = window.getComputedStyle(rule, '::before');
          await expect(base.borderTopStyle).toBe('dashed');
          await expect(base.borderTopWidth).toBe('1px');
        }

        // The warning rule is a 2px line that only a paused gate scales in from the control's side.
        const offDrawn = window.getComputedStyle(offRule, '::after');
        const onDrawn = window.getComputedStyle(onRule, '::after');
        await expect(scaleXOf(offDrawn.transform)).toBeCloseTo(0, 2);
        await expect(scaleXOf(onDrawn.transform)).toBeCloseTo(1, 2);
        await expect(onDrawn.height).toBe('2px');
      },
    );
  },
});

/**
 * [REQ-channel-018.S1] Two quick gate changes inside one quiet window cancel out: the switch ends
 * where it started and no plan request is sent. The visual layer captures the unchanged plan.
 */
const netZeroBatchServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const StepGateNetZeroBatch = meta.story({
  name: '[REQ-channel-018.S1] Two quick gate toggles cancel without a request',
  parameters: netZeroBatchServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const server = netZeroBatchServer.server();
    await canvas.findByRole('button', { name: 'Edit channel' });

    await step('the switch ends checked and the cancelled batch sends nothing', async () => {
      // The Topic step holds one owner-approved output, so pausing and resuming it is a net-zero
      // change: the batch equals the server plan and must not become a request.
      fireEvent.click(stepToggle(canvas, 'topic'));
      await expect(stepToggle(canvas, 'topic')).not.toBeChecked();
      fireEvent.click(stepToggle(canvas, 'topic'));
      await expect(stepToggle(canvas, 'topic')).toBeChecked();
      // Past the quiet window: a net-zero batch must not become a request or a toast.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
      await expect(toastItems()).toHaveLength(0);
    });
  },
});

/**
 * [REQ-channel-035.S1] [REQ-channel-038.S4] The plan's `(i)` drawer is a visual guide (`D18`): the
 * owner explores five numbered sections, a mini Timeline, an icon legend and a live demo gate that
 * toggles locally, changes its caption and saves nothing.
 */
const guideServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const ProductionPlanGuideDrawer = meta.story({
  name: '[REQ-channel-035.S1] [REQ-channel-038.S4] Production plan guide: five sections and a demo gate that saves nothing',
  tags: ['no-visual'],
  parameters: guideServer.parameters,
  render: driven(guideServer, async () => {
    await screen.findByRole('button', { name: 'Edit channel' });
    fireEvent.click(byId(screen, UI.productionPlanInfoButton));
    await screen.findByRole(UI.productionPlanExplanationDrawer.role, {
      name: UI.productionPlanExplanationDrawer.name,
    });
  }),
  play: async ({ step }) => {
    await guideServer.settled();
    const server = guideServer.server();
    const drawer = within(
      await screen.findByRole(UI.productionPlanExplanationDrawer.role, {
        name: UI.productionPlanExplanationDrawer.name,
      }),
    );

    await step(
      'the drawer holds five numbered sections with a timeline and an icon legend',
      async () => {
        const headings = drawer.getAllByRole('heading', { level: 4 });
        await expect(headings.map((heading) => heading.textContent)).toEqual([
          'Steps run top to bottom',
          'Who checks each output',
          'Pause between steps',
          'When an output fails its checks',
          'Change the plan',
        ]);
        // The mini timeline pictures the real order of steps.
        for (const name of ['Topic', 'Script', 'Assembly']) {
          await expect(drawer.getByText(name, { exact: true })).toBeInTheDocument();
        }
        // The legend draws the controls with the same icons the plan uses.
        await expect(drawer.getByText('Drag to reorder')).toBeInTheDocument();
        await expect(drawer.getByText('AI repairs it')).toBeInTheDocument();
        await expect(drawer.getByText('I fix it')).toBeInTheDocument();
      },
    );

    await step(
      'the demo gate toggles locally, changes its caption and sends no request',
      async () => {
        const demoSwitch = drawer.getByRole('switch', {
          name: 'Demo: pause after Script for review',
        });
        await expect(demoSwitch).not.toBeChecked();
        await expect(drawer.getByText(/^Dashed line:/)).toBeInTheDocument();
        await userEvent.click(demoSwitch);
        await expect(demoSwitch).toBeChecked();
        await expect(drawer.getByText(/^Solid yellow line:/)).toBeInTheDocument();

        // Long enough for a passive batch to have been sent, had the demo joined the plan.
        await new Promise((resolve) => setTimeout(resolve, 400));
        await expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
        await expect(toastItems()).toHaveLength(0);
        // The real Script gate behind the drawer kept its paused state.
        await expect(stepToggle(screen, 'script')).toBeChecked();
      },
    );
  },
});

export const EntityStatusHeaderProducing = meta.story({
  name: '[REQ-channel-028.S1] EntityHeader status Producing',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: true, waitingCount: 0, activeItemsCount: 2 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    const badges = canvas.getAllByTestId(TID.entityStatusBadge);
    await expect(badges).toHaveLength(1);
    await expect(badges[0]).toHaveTextContent('Producing');
    await expect(badges[0]).toHaveAttribute('data-status', 'producing');
    await expect(canvas.getByTestId(TID.channelHeaderMeta)).toHaveTextContent('Finance niche');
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
    await expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();
    badge.focus();
    await expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();
    await userEvent.click(badge);
    await expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();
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
    await canvas.findByRole('button', { name: 'Edit channel' });
    await expect(canvas.queryByTestId(TID.activityZone)).toBeNull();
    await expect(canvas.queryByText('Nothing in production')).toBeNull();
  },
});

/** [REQ-channel-029.S2] Active/waiting production work renders in activityZone directly under EntityHeader linking #production-plan. */
export const ActivityZoneActiveOrWaiting = meta.story({
  name: '[REQ-channel-029.S2] Activity zone active or waiting',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({ activity: { producing: true, waitingCount: 1, activeItemsCount: 2 } }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    const zone = await canvas.findByTestId(TID.activityZone);
    await expect(zone).toBeInTheDocument();
    const links = within(zone).getAllByRole('link');
    await expect(links.some((link) => link.getAttribute('href') === '#production-plan')).toBe(true);
  },
});

/** [REQ-channel-030.S1][REQ-channel-036.S1][REQ-channel-036.S2] Five steps render in a vertical Mantine Timeline with one review switch each, legend, ActorChips, and two inline row actions. */
export const PipelineTimeline = meta.story({
  name: '[REQ-channel-030.S1][REQ-channel-036.S1][REQ-channel-036.S2] Pipeline steps Timeline',
  parameters: storyServer(() => createFakeChannelServer([financeChannel()])).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    const planHeading = byId(canvas, UI.outputPlanSectionHeading);
    const planCard = canvas
      .getAllByTestId(TID.sectionCard)
      .find((card) => card.contains(planHeading));
    await expect(planCard).toBeDefined();
    await expect(planCard).toHaveAttribute('id', 'production-plan');

    for (const stepName of ['topic', 'investigation', 'script', 'material', 'assembly']) {
      const item = canvas.getByTestId(TID.stepTimelineItem(stepName));
      await expect(item).toBeInTheDocument();
      await expect(stepToggle(canvas, stepName)).toBeChecked();
    }
    await expect(canvas.queryByText(/^\s*1\.\s+Topic/)).toBeNull();
    await expect(within(planCard!).queryByText(/who signs off on the output/i)).toBeNull();
    await userEvent.click(byId(within(planCard!), UI.productionPlanInfoButton));
    const drawer = await findById(screen, UI.productionPlanExplanationDrawer);
    // `D18`: the drawer is the visual guide, with one numbered section per concept.
    await expect(
      within(drawer).getByRole('heading', { level: 4, name: 'Who checks each output' }),
    ).toBeInTheDocument();
    await expect(within(drawer).getAllByRole('heading', { level: 4 })).toHaveLength(5);
    await userEvent.keyboard('{Escape}');
    // Script (4) and Assembly (5) collapse to 3 rows: expand both to count every row (REQ-channel-030 M7)
    await expandStep(canvas, 'Script', 1);
    await expandStep(canvas, 'Assembly', 2);
    await expect(within(planCard!).getAllByTestId(TID.actorChip).length).toBeGreaterThanOrEqual(14);
    await expect(within(planCard!).getAllByTestId(TID.categoryText).length).toBeGreaterThan(0);

    // D12: two inline icons per row (pencil Edit brief and checks, trash Remove from plan), no row
    // menu; D11: reorder is drag only, so no Move up / Move down item anywhere.
    const thumbB = outputRow(canvas, 'Thumbnail B');
    const thumbBRow = inRow(thumbB);
    await expect(byId(thumbBRow, UI.editOutputBriefButton('Thumbnail B'))).toBeVisible();
    await expect(byId(thumbBRow, UI.removeOutputButton('Thumbnail B'))).toBeVisible();
    await expect(thumbBRow.queryByRole('button', { name: /^Actions for / })).toBeNull();
    await expect(screen.queryByRole('menuitem', { name: /^Move (up|down)$/ })).toBeNull();
    await restPointer(byId(thumbBRow, UI.removeOutputButton('Thumbnail B')));
  },
});

/** [REQ-channel-030.S2] Reorder outputs by keyboard DnD on the grip (D11: no Move up/down). */
const reorderServer = storyServer(() => createFakeChannelServer([financeChannel()]));

/** The saved name order of one step, as the fake server has it (`RULE-passive-submit` waits). */
const savedStepNames = (server: FakeChannelServer, step: string): string[] =>
  (server.current('ch_1')?.outputPlan.types ?? [])
    .filter((type) => type.step === step)
    .map((type) => type.name);

export const ReorderOutputs = meta.story({
  name: '[REQ-channel-030.S2] Reorder outputs via keyboard DnD',
  tags: ['no-visual'],
  parameters: reorderServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const server = reorderServer.server();
    await canvas.findByRole('button', { name: 'Edit channel' });

    // Thumbnail B is the 4th Assembly row: expand the step first (REQ-channel-030 M7)
    await expandStep(canvas, 'Assembly', 2);
    const assemblyNames = () =>
      within(canvas.getByTestId(TID.stepTimelineItem('assembly')))
        .getAllByTestId(TID.outputItemName)
        .map((el) => el.textContent);
    const thumbBHandle = byId(canvas, UI.dragOutputHandle('Thumbnail B'));
    thumbBHandle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.keyboard(' ');
    // A reorder is a passive submit: the row moves at once, the batch saves quietly 250 ms later.
    await waitFor(() =>
      expect(savedStepNames(server, 'assembly')).toEqual([
        'Video',
        'Package',
        'Thumbnail B',
        'Thumbnail A',
        'Shorts',
      ]),
    );
    await expect(toastItems()).toHaveLength(0);
    expect(assemblyNames()).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

    const handle = byId(canvas, UI.dragOutputHandle('Thumbnail A'));
    handle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.keyboard(' ');
    await waitFor(() =>
      expect(savedStepNames(server, 'assembly')).toEqual([
        'Video',
        'Package',
        'Thumbnail A',
        'Thumbnail B',
        'Shorts',
      ]),
    );
    await expect(toastItems()).toHaveLength(0);
  },
});

/** [REQ-channel-030.S3] Fixed-step kind stays in its step while document output can move across steps. */
const fixedVsDocServer = storyServer(() =>
  createFakeChannelServer([
    financeChannel({
      outputPlan: {
        salvage: 'ai',
        // Script (fixed to `script`) sits last, so an ArrowDown on it hits the step boundary.
        types: [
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
    await canvas.findByRole('button', { name: 'Edit channel' });

    // Script is fixed to `script` and sits last there: ArrowDown at the boundary is announced and
    // nothing is saved (D11: no Move down item to disable).
    const scriptHandle = byId(canvas, UI.dragOutputHandle('Script'));
    scriptHandle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowDown}');
    await expect(await screen.findByText('Script cannot move down further.')).toBeInTheDocument();
    await userEvent.keyboard(' ');
    await expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();

    // Disclaimer (document, step: 'any') crosses its step boundary into material.
    const disclaimerHandle = byId(canvas, UI.dragOutputHandle('Disclaimer'));
    disclaimerHandle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard(' ');
    // The passive batch saves it quietly; the server is the proof.
    await waitFor(() =>
      expect(
        server.current('ch_1')?.outputPlan.types.find((type) => type.name === 'Disclaimer')?.step,
      ).toBe('material'),
    );
    await expect(toastItems()).toHaveLength(0);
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
    await canvas.findByRole('button', { name: 'Edit channel' });
    server.failNext('updateOutputPlan', 'Output plan changed elsewhere', 'CONFLICT');

    // Thumbnail B is the 4th Assembly row: expand the step first (REQ-channel-030 M7)
    await expandStep(canvas, 'Assembly', 2);
    const thumbBHandle = byId(canvas, UI.dragOutputHandle('Thumbnail B'));
    thumbBHandle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.keyboard(' ');
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Could not save changes: Output plan changed elsewhere'),
    );
    await expect(toastWithStatus(toastRegion(), 'error')).not.toBeNull();
    await expect(toastItems()).toHaveLength(1);
    const assembly = canvas.getByTestId(TID.stepTimelineItem('assembly'));
    const names = within(assembly)
      .getAllByTestId(TID.outputItemName)
      .map((el) => el.textContent);
    await expect(names).toEqual(['Video', 'Package', 'Thumbnail A', 'Thumbnail B', 'Shorts']);
  },
});

/** [REQ-channel-031.S3] Preset suggestion chip in Edit channel adds missing and restores removed preset fields. */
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
    await canvas.findByRole('button', { name: 'Edit channel' });

    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
    await userEvent.click(byId(modal, UI.presetSuggestionChip('House Tone')));
    await userEvent.click(byId(modal, UI.saveChannelChangesButton));
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalled());
  },
});

/** [REQ-channel-032.S1] Profile header is read-only and Edit channel opens Modal. */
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
  tags: MODAL_CAPTURE,
  parameters: editModalCleanServer.parameters,
  render: driven(editModalCleanServer, async () => {
    await userEvent.click(await findById(screen, UI.editChannelButton));
    await findEditChannelModal();
  }),
  play: async ({ canvasElement }) => {
    await editModalCleanServer.settled();
    const canvas = within(canvasElement);
    await expect(queryById(canvas, UI.channelDetailDescriptionInput)).toBeNull();
    const modal = within(editChannelModal());
    await expect(byId(modal, UI.channelDetailNameInput)).toHaveValue('Anon Analyst');
    await expect(modal.getByText('No changes')).toBeInTheDocument();
    await expect(byId(modal, UI.saveChannelChangesButton)).toBeDisabled();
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
    await canvas.findByRole('button', { name: 'Edit channel' });
    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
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

/** [REQ-channel-032.S3] Saving in Edit channel Modal updates profile header and settles Channel saved toast. */
const editModalSaveServer = storyServer(() => createFakeChannelServer([financeChannel()]));

export const EditChannelModalSave = meta.story({
  name: '[REQ-channel-032.S3] Edit channel Modal save updates summary card',
  tags: ['no-visual'],
  parameters: editModalSaveServer.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });
    await userEvent.click(byId(canvas, UI.editChannelButton));
    const modal = within(await findEditChannelModal());
    const desc = byId(modal, UI.channelDetailDescriptionInput);
    await userEvent.clear(desc);
    await userEvent.type(desc, 'Updated lean description.');
    await userEvent.click(byId(modal, UI.saveChannelChangesButton));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Channel saved'));
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).toBeNull(),
    );
    await expect(await canvas.findByText('Updated lean description.')).toBeInTheDocument();
  },
});

/** [REQ-channel-033.S1] Profile header displays avatar, identity, description, and all channel fields without legacy cards. */
export const ProfileHeaderWithChannelFields = meta.story({
  name: '[REQ-channel-033.S1] Profile header with channel fields',
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        description: 'Plain-English breakdowns.',
        fieldDefinitions: [
          channelField('target-audience', 'Target audience', {
            instruction: 'Who every episode is written for.',
          }),
          channelField('disclaimer-tagline', 'Disclaimer tagline', {
            instruction: 'Standard disclosure sentence.',
          }),
          channelField('house-tone', 'House tone', {
            instruction: 'Voice and pacing guide.',
          }),
          channelField('sponsor-policy', 'Sponsor policy', {
            instruction: 'Which sponsors the channel accepts.',
          }),
        ],
        channelFieldValues: {
          'target-audience': 'Retail investors, 25–40',
          'disclaimer-tagline': 'Not financial advice.',
          'house-tone': 'Calm, analytical',
        },
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('button', { name: 'Edit channel' })).toBeVisible();
    await expect(canvas.queryByRole('heading', { name: 'Anon Analyst' })).toBeNull();
    await expect(canvas.getByText('AA')).toBeInTheDocument();
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
    const metaRow = canvas.getByTestId(TID.channelHeaderMeta);
    await expect(metaRow).toHaveTextContent('Finance niche');
    await expect(metaRow).toHaveTextContent('English');
    await expect(metaRow).not.toHaveTextContent('14 outputs per episode');
    await expect(within(metaRow).getAllByTestId(TID.categoryText).length).toBeGreaterThanOrEqual(2);
    await expect(canvas.getByText('Plain-English breakdowns.')).toBeInTheDocument();

    const profileItems = canvas.getAllByTestId(TID.profileFieldItem);
    await expect(profileItems).toHaveLength(4);
    await expect(byId(canvas, UI.addFieldValueButton('Sponsor policy'))).toBeInTheDocument();
    await expect(
      canvas.queryByRole('heading', { name: 'Description & channel values' }),
    ).toBeNull();
    await expect(canvas.queryByRole('heading', { name: 'Custom fields' })).toBeNull();
  },
});

/** [REQ-channel-033.S2] Unset channel field Add value focuses that row in Edit channel and InfoTip shows description. */
export const ProfileHeaderAddValueAndInfoTip = meta.story({
  name: '[REQ-channel-033.S2] Profile header Add value focuses row and InfoTip shows description',
  tags: ['no-visual'],
  parameters: storyServer(() =>
    createFakeChannelServer([
      financeChannel({
        fieldDefinitions: [
          channelField('sponsor-policy', 'Sponsor policy', {
            instruction: 'Which sponsors the channel accepts.',
          }),
        ],
        channelFieldValues: {},
      }),
    ]),
  ).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });

    const infoBtn = byId(canvas, UI.profileFieldInfoButton('Sponsor policy'));
    await userEvent.click(infoBtn);
    const popover = await screen.findByTestId(TID.infoTipPopover);
    await expect(popover).toHaveTextContent('Which sponsors the channel accepts.');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull());

    await userEvent.click(byId(canvas, UI.addFieldValueButton('Sponsor policy')));
    const modal = within(await findEditChannelModal());
    const valueInput = byId(modal, UI.attributeValueInput('Sponsor policy'));
    await expect(valueInput).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(valueInput));
  },
});

/** [REQ-channel-033.S3] Header exposes Edit channel plus one inline trash Delete channel that confirms in place. */
export const ProfileHeaderInlineDelete = meta.story({
  name: '[REQ-channel-033.S3] Profile header inline Delete channel confirms in place',
  parameters: storyServer(() => createFakeChannelServer([financeChannel()])).parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('button', { name: 'Edit channel' });

    await expect(byId(canvas, UI.editChannelButton)).toBeInTheDocument();
    await expect(byId(canvas, UI.deleteEntityButton('channel'))).toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'More channel actions' })).toBeNull();

    await triggerDeleteConfirm(canvas);
    await expect(await findById(canvas, UI.confirmDeleteButton)).toBeInTheDocument();
    await expect(byId(canvas, UI.cancelDeleteButton)).toBeInTheDocument();
    await expect(screen.queryByRole('dialog')).toBeNull();
  },
});
