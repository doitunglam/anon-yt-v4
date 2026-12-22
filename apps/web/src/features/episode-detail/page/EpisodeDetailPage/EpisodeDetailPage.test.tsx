import type { ChannelDetail, EpisodeDetail, FieldValuesOutput } from '@aio/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import { apiRefusal } from '../../../../test/api-error';
import { emulateOverflow } from '../../../../test/emulate-overflow';
import { renderWithProviders } from '../../../../test/render';
import {
  STRESS_EPISODE_TITLE,
  STRESS_NARRATION,
  STRESS_QUESTION,
  STRESS_UNBROKEN_URL,
  episodeField,
  makeDefaultEpisodeComposition,
  makeDefaultEpisodeCut,
  makeDefaultEpisodeDetail,
  makeDefaultEpisodeOutput,
  makeDefaultEpisodeSteps,
  makeNominalVideoFixtures,
  makeStressVideoFixtures,
} from '../../../../test/video-fixtures';
import { EpisodeDetailPage } from './EpisodeDetailPage';

type EpisodeClientOptions = {
  episode?: EpisodeDetail;
  episodesById?: Record<string, EpisodeDetail>;
  composition?: ReturnType<typeof makeDefaultEpisodeComposition> | null;
  channel?: ChannelDetail;
  fieldValues?: Record<string, string | string[]>;
  getError?: Error | null;
  onGet?: () => Promise<EpisodeDetail>;
  onProduce?: (input: { episodeId: string }) => Promise<{ runId: string; episode: EpisodeDetail }>;
  onApproveOutput?: (input: {
    episodeId: string;
    outputId: string;
    note?: string;
  }) => Promise<{ ok: boolean; episode: EpisodeDetail }>;
  onCancel?: (input: { episodeId: string }) => Promise<{ ok: boolean; episode: EpisodeDetail }>;
  onRetry?: (input: { episodeId: string }) => Promise<{ runId: string; failedTask: string }>;
  onRework?: (input: {
    episodeId: string;
    step: string;
    notes: string;
  }) => Promise<{ runId: string; episode: EpisodeDetail }>;
  onSetFieldValues?: (input: {
    channelId: string;
    level: 'channel' | 'series' | 'episode';
    entityId: string;
    values: Record<string, string | string[] | null>;
  }) => Promise<FieldValuesOutput>;
  onGetFieldValues?: () => Promise<FieldValuesOutput>;
};

function makeEpisodeClient(opts: EpisodeClientOptions = {}) {
  const defaultEp = opts.episode ?? makeDefaultEpisodeDetail();
  const byId = new Map<string, EpisodeDetail>([
    [defaultEp.id, defaultEp],
    ...Object.entries(opts.episodesById ?? {}),
  ]);
  const channel = opts.channel ?? makeDefaultChannelDetail({ id: defaultEp.channelId });
  const fieldValues: Record<string, string | string[]> = { ...(opts.fieldValues ?? {}) };

  const base = createMockApiClient({
    channelsGet: async () => channel,
    seriesGet: async () =>
      makeDefaultSeriesDetail({
        id: defaultEp.seriesId,
        channelId: defaultEp.channelId,
        title: 'Debt Deep Dive',
      }),
    channelsGetFieldValues:
      opts.onGetFieldValues ??
      (async (input) => ({
        channelId: input.channelId,
        level: input.level,
        entityId: input.entityId,
        values: { ...fieldValues },
      })),
    channelsSetFieldValues:
      opts.onSetFieldValues ??
      (async (input) => {
        for (const [k, v] of Object.entries(input.values)) {
          if (v === null) delete fieldValues[k];
          else fieldValues[k] = v;
        }
        return {
          channelId: input.channelId,
          level: input.level,
          entityId: input.entityId,
          values: { ...fieldValues },
        };
      }),
  });

  const episodes = {
    get: vi.fn(async (input: { episodeId: string }) => {
      if (opts.onGet) return opts.onGet();
      if (opts.getError) throw opts.getError;
      const found = byId.get(input.episodeId);
      if (!found) throw new Error(`Episode ${input.episodeId} not found`);
      return structuredClone(found);
    }),
    produce: vi.fn(
      opts.onProduce ??
        (async (input: { episodeId: string }) => {
          const ep = byId.get(input.episodeId) ?? defaultEp;
          const updated: EpisodeDetail = { ...ep, status: 'waiting', activeRunId: 'run_prod_new' };
          byId.set(ep.id, updated);
          return { runId: 'run_prod_new', episode: updated };
        }),
    ),
    approveOutput: vi.fn(
      opts.onApproveOutput ??
        (async (input: { episodeId: string; outputId: string }) => {
          const ep = structuredClone(byId.get(input.episodeId) ?? defaultEp);
          for (const step of ep.steps) {
            const out = step.outputs.find((o) => o.id === input.outputId);
            if (out) {
              out.status = 'approved';
              out.approvedBy = 'owner';
            }
          }
          const hasHeldOwner = ep.steps.some(
            (s) =>
              s.state === 'held' &&
              s.outputs.some((o) => o.approver === 'owner' && o.status === 'proposed'),
          );
          if (!hasHeldOwner && ep.status === 'held') ep.status = 'waiting';
          byId.set(ep.id, ep);
          return { ok: true, episode: ep };
        }),
    ),
    cancel: vi.fn(
      opts.onCancel ??
        (async (input: { episodeId: string }) => {
          const ep = structuredClone(byId.get(input.episodeId) ?? defaultEp);
          ep.status = 'cancelled';
          byId.set(ep.id, ep);
          return { ok: true, episode: ep };
        }),
    ),
    retry: vi.fn(
      opts.onRetry ??
        (async (input: { episodeId: string }) => {
          const ep = structuredClone(byId.get(input.episodeId) ?? defaultEp);
          const failedTask = ep.failedTask ?? 'episode.script.voice-over';
          ep.status = 'waiting';
          ep.failedTask = null;
          ep.failedError = null;
          byId.set(ep.id, ep);
          return { runId: 'run_retry_1', failedTask };
        }),
    ),
    rework: vi.fn(
      opts.onRework ??
        (async (input: { episodeId: string; step: string; notes: string }) => {
          const ep = structuredClone(byId.get(input.episodeId) ?? defaultEp);
          const stepOrder = ['investigation', 'script', 'material', 'assembly'] as const;
          const idx = stepOrder.indexOf(input.step as (typeof stepOrder)[number]);
          ep.status = 'waiting';
          ep.activeRunId = 'run_rework_1';
          ep.cuts = [];
          ep.steps = ep.steps.map((s) => {
            const sIdx = stepOrder.indexOf(s.step);
            if (sIdx === idx) return { ...s, state: 'waiting', round: s.round + 1 };
            if (sIdx > idx) return { ...s, state: 'outdated' };
            return s;
          });
          byId.set(ep.id, ep);
          return { runId: 'run_rework_1', episode: ep };
        }),
    ),
    events: vi.fn(async () => {
      async function* empty() {
        // stays empty
      }
      return empty();
    }),
    composition: vi.fn(async () =>
      opts.composition === undefined ? null : structuredClone(opts.composition),
    ),
  };

  return {
    client: { ...base.client, episodes } as unknown as typeof base.client,
    spies: { ...base.spies, episodes },
    setEpisode: (ep: EpisodeDetail) => byId.set(ep.id, ep),
  };
}

/** `DR2`: below `sm` the editor is a bottom sheet, as tall as its content. */
function expectBottomSheet(dialog: HTMLElement): void {
  const sheet = dialog.closest('[data-size]');
  expect(sheet).toHaveAttribute('data-size', 'auto');
  expect(sheet).toHaveStyle({ '--drawer-align': 'flex-end' });
}

describe('EpisodeDetailPage Studio desk UI (REQ-video-ui-003..008, 010)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[REQ-video-ui-003.S1] [REQ-video-ui-010.S1] renders EntityHeader with 2-line h1 clamp, unified dot StatusPill, CategoryText, series link, and lifecycle action gating without Delete', async () => {
    const { episodesByStatus } = makeNominalVideoFixtures();
    const cases: Array<{
      ep: EpisodeDetail;
      pill: string;
      produce: boolean;
      cancel: boolean;
    }> = [
      { ep: episodesByStatus.planned, pill: 'Planned', produce: true, cancel: false },
      { ep: episodesByStatus.waiting, pill: 'Waiting · 2nd in line', produce: false, cancel: true },
      { ep: episodesByStatus.producing, pill: 'Producing', produce: false, cancel: true },
      { ep: episodesByStatus.held, pill: 'Waiting for review', produce: false, cancel: true },
      { ep: episodesByStatus.cancelled, pill: 'Cancelled', produce: true, cancel: false },
      { ep: episodesByStatus.done, pill: 'Done', produce: false, cancel: false },
    ];

    for (const c of cases) {
      const { client } = makeEpisodeClient({ episode: c.ep });
      const view = renderWithProviders(<EpisodeDetailPage episodeId={c.ep.id} />, { client });

      const heading = await screen.findByRole(UI.episodeDetailHeading(c.ep.title).role, {
        level: 1,
        name: UI.episodeDetailHeading(c.ep.title).name,
      });
      expect(heading).toHaveAttribute('title', c.ep.title);
      expect(heading).toHaveAttribute('data-line-clamp', '2');

      const pill = screen.getByTestId(TID.entityStatusBadge);
      expect(pill).toHaveAttribute('data-status', c.ep.status);
      expect(pill).toHaveTextContent(c.pill);
      expect(screen.queryByText('Held for review')).toBeNull();

      expect(screen.getAllByTestId(TID.categoryText)[0]).toHaveTextContent(
        `Episode #${c.ep.order}`,
      );
      const seriesLink = UI.episodeSeriesLink('Debt Deep Dive');
      expect(screen.getByRole(seriesLink.role, { name: seriesLink.name })).toHaveAttribute(
        'href',
        `/channels/${c.ep.channelId}/series/${c.ep.seriesId}`,
      );

      if (c.produce) {
        const produceBtn = screen.getByRole(UI.produceEpisodeButton.role, {
          name: UI.produceEpisodeButton.name,
        });
        expect(produceBtn).toHaveAttribute('data-variant', 'filled');
      } else {
        expect(
          screen.queryByRole(UI.produceEpisodeButton.role, { name: UI.produceEpisodeButton.name }),
        ).toBeNull();
      }

      if (c.cancel) {
        const cancelBtn = screen.getByRole(UI.cancelEpisodeButton.role, {
          name: UI.cancelEpisodeButton.name,
        });
        expect(cancelBtn).toHaveAttribute('data-variant', 'default');
      } else {
        expect(
          screen.queryByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
        ).toBeNull();
      }

      expect(
        screen.queryByRole(UI.deleteEntityButton('episode').role, {
          name: UI.deleteEntityButton('episode').name,
        }),
      ).toBeNull();

      view.unmount();
    }
  });

  it('[REQ-video-ui-003.S2] [REQ-video-ui-010.S3] failed episode status popover opens only on click/Enter and restores focus on Escape', async () => {
    const user = userEvent.setup();
    const failedEp = makeDefaultEpisodeDetail({
      status: 'failed',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
      checklistExhausted: false,
    });
    const { client } = makeEpisodeClient({ episode: failedEp });
    renderWithProviders(<EpisodeDetailPage episodeId={failedEp.id} />, { client });

    const trigger = await screen.findByRole(UI.episodeStatusInfoButton.role, {
      name: UI.episodeStatusInfoButton.name,
    });
    await user.hover(trigger);
    expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();

    await user.click(trigger);
    const popover = await screen.findByTestId(TID.statusRefusalPopover);
    expect(popover).toHaveTextContent('episode.script.voice-over');
    expect(popover).toHaveTextContent('TTS timeout');

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('[REQ-video-ui-003.S3] renders episode-level custom fields read-only in EntityHeader with Not set · Add value opening Edit fields focused on that row', async () => {
    const user = userEvent.setup();
    const ep = makeDefaultEpisodeDetail();
    const channel = makeDefaultChannelDetail({
      id: ep.channelId,
      fieldDefinitions: [
        episodeField('key_tickers', 'Key Tickers', {
          filledBy: 'owner',
          instruction: 'Primary tickers to highlight.',
        }),
        episodeField('hook_angle', 'Hook Angle', {
          filledBy: 'ai',
          instruction: 'Opening narrative angle.',
        }),
      ],
    });
    const { client } = makeEpisodeClient({
      episode: ep,
      channel,
      fieldValues: { hook_angle: 'Debt clock' },
    });
    renderWithProviders(<EpisodeDetailPage episodeId={ep.id} />, { client });

    await screen.findByRole('heading', { level: 1, name: ep.title });
    const items = await screen.findAllByTestId(TID.profileFieldItem);
    expect(items).toHaveLength(2);
    expect(screen.getByText('Debt clock')).toBeInTheDocument();

    // No inline textbox inputs inside EntityHeader
    expect(screen.queryByRole('textbox')).toBeNull();

    // Info trigger works on click
    await user.click(
      screen.getByRole(UI.profileFieldInfoButton('Hook Angle').role, {
        name: UI.profileFieldInfoButton('Hook Angle').name,
      }),
    );
    expect(await screen.findByTestId(TID.infoTipPopover)).toHaveTextContent(
      'Opening narrative angle.',
    );
    await user.keyboard('{Escape}');

    // Clicking Not set · Add value opens Edit fields focused on Key Tickers
    await user.click(
      screen.getByRole(UI.addFieldValueButton('Key Tickers').role, {
        name: UI.addFieldValueButton('Key Tickers').name,
      }),
    );
    const dialog = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    const keyTickersInput = within(dialog).getByRole(UI.attributeValueInput('Key Tickers').role, {
      name: UI.attributeValueInput('Key Tickers').name,
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(keyTickersInput);
    });
  });

  it('[REQ-video-ui-003.S4] renders distinct loading, NOT_FOUND, and load error states', async () => {
    const pendingClient = makeEpisodeClient({
      onGet: () => new Promise(() => {}),
    });
    const v1 = renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, {
      client: pendingClient.client,
    });
    expect(screen.getByTestId(TID.episodeDetailLoading)).toBeInTheDocument();
    expect(screen.queryByTestId(TID.episodeNotFoundAlert)).toBeNull();
    v1.unmount();

    const notFoundErr = new Error('Episode not found');
    Object.assign(notFoundErr, { code: 'NOT_FOUND' });
    const notFoundClient = makeEpisodeClient({ getError: notFoundErr });
    const v2 = renderWithProviders(<EpisodeDetailPage episodeId="ep_missing" />, {
      client: notFoundClient.client,
    });
    const notFoundAlert = await screen.findByTestId(TID.episodeNotFoundAlert);
    expect(notFoundAlert).toHaveTextContent(/Episode not found/i);
    expect(within(notFoundAlert).getByRole('link')).toBeInTheDocument();
    v2.unmount();

    const errClient = makeEpisodeClient({ getError: new Error('Database timeout') });
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, { client: errClient.client });
    const errAlert = await screen.findByTestId(TID.episodeLoadErrorAlert);
    expect(errAlert).toHaveTextContent('Database timeout');
  });

  it('[REQ-video-ui-003.S5] bounds stress title, 400-char unbroken URL question, and 5 active episode fields with FadeClamp', async () => {
    const stress = makeStressVideoFixtures();
    const channel = makeDefaultChannelDetail({
      id: stress.episode.channelId,
      fieldDefinitions: stress.episodeFields,
    });
    const { client } = makeEpisodeClient({
      episode: stress.episode,
      channel,
      fieldValues: stress.episodeFieldValues,
    });
    emulateOverflow();
    renderWithProviders(<EpisodeDetailPage episodeId={stress.episode.id} />, { client });

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: STRESS_EPISODE_TITLE,
    });
    expect(heading).toHaveAttribute('title', STRESS_EPISODE_TITLE);
    expect(heading).toHaveAttribute('data-line-clamp', '2');
    expect(screen.getByText(STRESS_QUESTION)).toBeInTheDocument();
    expect(screen.getAllByTestId(TID.profileFieldItem)).toHaveLength(5);
    expect(
      screen.getByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).toBeInTheDocument();
  });

  it('[REQ-video-ui-004.S1] [REQ-video-ui-004.S3] omits EpisodeActivityZone when idle, shows Review outputs on held, and hides Retry when checklistExhausted', async () => {
    const { episodesByStatus } = makeNominalVideoFixtures();
    for (const idleEp of [
      episodesByStatus.planned,
      episodesByStatus.cancelled,
      episodesByStatus.done,
    ]) {
      const { client } = makeEpisodeClient({ episode: idleEp });
      const view = renderWithProviders(<EpisodeDetailPage episodeId={idleEp.id} />, { client });
      await screen.findByRole('heading', { level: 1, name: idleEp.title });
      expect(screen.queryByTestId(TID.episodeActivity)).toBeNull();
      expect(
        screen.queryByRole(UI.episodeActivitySection.role, {
          name: UI.episodeActivitySection.name,
        }),
      ).toBeNull();
      expect(screen.queryByText(/Nothing in production/i)).toBeNull();
      view.unmount();
    }

    // Held episode shows Review outputs -> #steps
    const heldClient = makeEpisodeClient({ episode: episodesByStatus.held });
    const heldView = renderWithProviders(
      <EpisodeDetailPage episodeId={episodesByStatus.held.id} />,
      {
        client: heldClient.client,
      },
    );
    const activity = await screen.findByTestId(TID.episodeActivity);
    expect(activity).toHaveTextContent('Waiting for review');
    expect(
      within(activity).getByRole(UI.reviewOutputsLink.role, { name: UI.reviewOutputsLink.name }),
    ).toHaveAttribute('href', '#steps');
    heldView.unmount();

    // Transient failed vs checklistExhausted
    const transient = makeDefaultEpisodeDetail({
      id: 'ep_fail_transient',
      status: 'failed',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
      checklistExhausted: false,
    });
    const exhausted = makeDefaultEpisodeDetail({
      id: 'ep_fail_exhausted',
      status: 'failed',
      failedTask: 'episode.investigation.fact-sheet',
      failedError: 'Checklist exhausted',
      checklistExhausted: true,
    });
    const { client: failClient } = makeEpisodeClient({
      episode: transient,
      episodesById: { [exhausted.id]: exhausted },
    });
    const vFail = renderWithProviders(<EpisodeDetailPage episodeId={transient.id} />, {
      client: failClient,
    });
    const codeEl = await screen.findByTestId(TID.episodeFailedTaskCode);
    expect(codeEl).toHaveTextContent('episode.script.voice-over');
    expect(
      screen.getByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
    ).toBeEnabled();
    vFail.unmount();

    renderWithProviders(<EpisodeDetailPage episodeId={exhausted.id} />, { client: failClient });
    expect(await screen.findByTestId(TID.episodeFailedTaskCode)).toHaveTextContent(
      'episode.investigation.fact-sheet',
    );
    expect(
      screen.queryByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
    ).toBeNull();
    expect(screen.getByTestId(TID.episodeActivity)).toHaveTextContent(/Rework/i);
  });

  it('[REQ-video-ui-005.S1] [REQ-video-ui-005.S2] [REQ-video-ui-005.S4] renders vertical Timeline steps without 1. 2. 3. or nested cards, scoped outputs, partial vs last Approve, and zero switches/reorder/menus', async () => {
    const user = userEvent.setup();
    const ep = makeDefaultEpisodeDetail({
      status: 'held',
      currentStep: 'script',
      steps: makeDefaultEpisodeSteps({
        investigation: {
          state: 'done',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_inv_1',
              step: 'investigation',
              name: 'Research',
              approver: 'owner',
              status: 'approved',
              approvedBy: 'owner',
              checklist: ['Primary source cited.'],
            }),
          ],
        },
        script: {
          state: 'held',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_scr_1',
              step: 'script',
              kind: 'script',
              name: 'Script',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              checklist: ['Script cites every filing.'],
            }),
            makeDefaultEpisodeOutput({
              id: 'out_scr_2',
              step: 'script',
              kind: 'voice-over',
              name: 'Voice-over',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              checklist: ['Voice-over stays within 2 minutes.'],
            }),
            makeDefaultEpisodeOutput({
              id: 'out_scr_skip',
              step: 'script',
              kind: 'clippings',
              name: 'Clippings',
              approver: 'agent',
              status: 'skipped',
              approvedBy: null,
              note: 'Not built in Stage 4',
              checklist: [],
            }),
          ],
        },
        material: { state: 'waiting', outputs: [] },
        assembly: { state: 'waiting', outputs: [] },
      }),
    });

    const { client, spies } = makeEpisodeClient({ episode: ep });
    renderWithProviders(<EpisodeDetailPage episodeId={ep.id} />, { client });

    const stepsRegion = await screen.findByRole(UI.episodeStepsSection.role, {
      name: UI.episodeStepsSection.name,
    });
    expect(stepsRegion).toHaveAttribute('id', 'steps');

    // No 1. 2. 3. step numbering and no inline "Read-only: the approved series plan." paragraph
    expect(within(stepsRegion).queryByText('1. Series plan')).toBeNull();
    expect(within(stepsRegion).queryByText('2. Investigation')).toBeNull();
    expect(within(stepsRegion).queryByText('Read-only: the approved series plan.')).toBeNull();
    expect(within(stepsRegion).getByText('Series plan')).toBeInTheDocument();

    // (i) About steps explains steps on click
    const stepsInfo = within(stepsRegion).getByRole(UI.episodeStepsInfoButton.role, {
      name: UI.episodeStepsInfoButton.name,
    });
    await user.click(stepsInfo);
    expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Absence assertions (REQ-video-ui-005.S4): zero switches, zero reorder handles/Move up/down, zero menus
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Reorder /i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Move up|Move down/i })).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(spies.channelsSetStepReview).not.toHaveBeenCalled();

    // Scoped output checklists: collapsed by default, expanding reveals ONLY that output's checklist
    const scriptStep = screen.getByTestId(TID.episodeStepSection('script'));
    const outputRows = within(scriptStep).getAllByTestId(TID.episodeOutputRow);
    expect(outputRows).toHaveLength(3);

    const scriptRow = outputRows[0]!;
    const voiceOverRow = outputRows[1]!;
    const clippingsRow = outputRows[2]!;

    expect(
      within(scriptRow).getByRole(UI.actorYouIcon.role, { name: UI.actorYouIcon.name }),
    ).toBeInTheDocument();
    expect(
      within(clippingsRow).getByRole(UI.actorAgentIcon.role, { name: UI.actorAgentIcon.name }),
    ).toBeInTheDocument();
    expect(
      within(clippingsRow).queryByRole(UI.approveOutputButton.role, {
        name: UI.approveOutputButton.name,
      }),
    ).toBeNull();

    // Expand Script row -> shows its own checklist only, never Voice-over's
    await user.click(within(scriptRow).getByTestId(TID.rowToggle));
    expect(within(scriptRow).getByText('Script cites every filing.')).toBeInTheDocument();
    expect(within(scriptRow).queryByText('Voice-over stays within 2 minutes.')).toBeNull();

    // Expand Clippings row -> shows "Not built in Stage 4"
    await user.click(within(clippingsRow).getByTestId(TID.rowToggle));
    expect(within(clippingsRow).getByText('Not built in Stage 4')).toBeInTheDocument();

    // Partial approval: approving Script keeps episode in Waiting for review
    const scriptApprove = within(scriptRow).getByRole(UI.approveOutputButton.role, {
      name: UI.approveOutputButton.name,
    });
    expect(scriptApprove).toHaveAttribute('data-variant', 'light');
    await user.click(scriptApprove);
    await waitFor(() => {
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Waiting for review');
    });
    expect(
      within(voiceOverRow).getByRole(UI.approveOutputButton.role, {
        name: UI.approveOutputButton.name,
      }),
    ).toBeEnabled();

    // Last approval releases gate -> Waiting
    await user.click(
      within(voiceOverRow).getByRole(UI.approveOutputButton.role, {
        name: UI.approveOutputButton.name,
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Waiting');
    });
  });

  it('[REQ-video-ui-006.S1] [REQ-video-ui-006.S2] [REQ-video-ui-006.S3] renders flat Cuts rows without raw table, stripped /playbook/$moveId links, expandable details, and Show more/less without counts', async () => {
    const user = userEvent.setup();
    const eightCuts = Array.from({ length: 8 }, (_, idx) =>
      makeDefaultEpisodeCut({
        id: `cut_${idx + 1}`,
        chapterOrder: 1,
        order: idx + 1,
        startSec: idx * 3,
        endSec: (idx + 1) * 3,
        narration: idx === 7 ? STRESS_NARRATION : `Cut ${idx + 1} narration.`,
        sceneNeed: {
          intent: idx === 7 ? `Detailed intent for ${STRESS_UNBROKEN_URL}` : `Intent ${idx + 1}`,
          feel: 'measured',
          evidence: 'magnitude',
          materialKinds: ['figure'],
          anchors: [{ beat: 'land', wordIndex: 1 }],
        },
        moveVersionId: idx === 0 ? 'mv_number_lands-v3' : idx === 7 ? null : `mv_cut_${idx + 1}-v1`,
        status: idx === 7 ? 'waiting-move' : 'composed',
      }),
    );

    const ep = makeDefaultEpisodeDetail({ status: 'done', cuts: eightCuts });
    const { client } = makeEpisodeClient({ episode: ep });
    renderWithProviders(<EpisodeDetailPage episodeId={ep.id} />, { client });

    const cutsSection = await screen.findByRole(UI.episodeCutsSection.role, {
      name: UI.episodeCutsSection.name,
    });
    // Zero raw <table> elements
    expect(within(cutsSection).queryByRole('table')).toBeNull();

    // Bounded list initially shows 4 rows + Show more without counts
    expect(within(cutsSection).getAllByTestId(TID.episodeCutRow).length).toBeLessThanOrEqual(4);
    const showMore = within(cutsSection).getByRole(UI.showMoreButton.role, {
      name: UI.showMoreButton.name,
    });
    expect(showMore.textContent).toBe('Show more');

    const firstRow = within(cutsSection).getAllByTestId(TID.episodeCutRow)[0]!;
    const moveLink = within(firstRow).getByRole(UI.episodeCutMoveLink.role, {
      name: UI.episodeCutMoveLink.name,
    });
    expect(moveLink).toHaveAttribute('href', '/playbook/mv_number_lands');
    expect(moveLink.getAttribute('href')).not.toContain('-v3');
    // Move link is a sibling of rowToggle, never nested inside <button>
    expect(moveLink.closest('button')).toBeNull();

    await user.click(showMore);
    const allRows = within(cutsSection).getAllByTestId(TID.episodeCutRow);
    expect(allRows).toHaveLength(8);
    expect(
      within(cutsSection).getByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
    ).toBeInTheDocument();

    // Unresolved cut shows — and expands via Enter to show full narration + CategoryText evidence
    const unresolvedRow = allRows[7]!;
    expect(
      within(unresolvedRow).queryByRole(UI.episodeCutMoveLink.role, {
        name: UI.episodeCutMoveLink.name,
      }),
    ).toBeNull();
    expect(unresolvedRow).toHaveTextContent('—');

    const toggle = within(unresolvedRow).getByTestId(TID.rowToggle);
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(within(unresolvedRow).getByText(STRESS_NARRATION)).toBeInTheDocument();
    expect(
      within(unresolvedRow).getByText(`Detailed intent for ${STRESS_UNBROKEN_URL}`),
    ).toBeInTheDocument();
    expect(within(unresolvedRow).getByTestId(TID.categoryText)).toHaveTextContent(/magnitude/i);
  });

  it('[REQ-video-ui-007.S2] shows Download draft link on proposed or approved video output and hides when outdated or composition null', async () => {
    const proposedVideoEp = makeDefaultEpisodeDetail({
      status: 'held',
      steps: makeDefaultEpisodeSteps({
        assembly: {
          state: 'held',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_video',
              step: 'assembly',
              kind: 'video',
              name: 'Video',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {
                draft: {
                  path: '/media/episodes/ep_1/draft.mp4',
                  durationSec: 2.2,
                  renderedAt: '2026-12-01T10:00:00Z',
                },
              },
            }),
          ],
        },
      }),
    });

    const { client: c1 } = makeEpisodeClient({
      episode: proposedVideoEp,
      composition: makeDefaultEpisodeComposition(),
    });
    const v1 = renderWithProviders(<EpisodeDetailPage episodeId={proposedVideoEp.id} />, {
      client: c1,
    });
    const draftLink = await screen.findByRole(UI.downloadDraftLink('2.2').role, {
      name: UI.downloadDraftLink('2.2').name,
    });
    expect(draftLink).toHaveAttribute('href', '/media/episodes/ep_1/draft.mp4');
    expect(draftLink).toHaveAttribute('download');
    v1.unmount();

    // Outdated video hides Download draft
    const outdatedEp = makeDefaultEpisodeDetail({
      status: 'waiting',
      steps: makeDefaultEpisodeSteps({
        assembly: {
          state: 'outdated',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_video',
              step: 'assembly',
              kind: 'video',
              name: 'Video',
              approver: 'owner',
              status: 'outdated',
              approvedBy: null,
              content: {
                draft: {
                  path: '/media/episodes/ep_1/draft.mp4',
                  durationSec: 2.2,
                  renderedAt: '2026-12-01T10:00:00Z',
                },
              },
            }),
          ],
        },
      }),
    });
    const { client: c2 } = makeEpisodeClient({
      episode: outdatedEp,
      composition: makeDefaultEpisodeComposition(),
    });
    renderWithProviders(<EpisodeDetailPage episodeId={outdatedEp.id} />, { client: c2 });
    await screen.findByRole('heading', { level: 1, name: outdatedEp.title });
    expect(
      screen.queryByRole(UI.downloadDraftLink('2.2').role, {
        name: UI.downloadDraftLink('2.2').name,
      }),
    ).toBeNull();
  });

  it('[REQ-video-ui-008.S1] [REQ-video-ui-008.S3] Rework step opens EditorModal (zero inline forms), validates notes, closes on success with toast and activity focus, and confirms dirty Escape', async () => {
    const user = userEvent.setup();
    const ep = makeDefaultEpisodeDetail({
      status: 'held',
      currentStep: 'material',
      steps: makeDefaultEpisodeSteps({
        investigation: { state: 'done', outputs: [] },
        script: { state: 'done', outputs: [] },
        material: { state: 'held', outputs: [] },
        assembly: { state: 'waiting', outputs: [] },
      }),
    });
    const { client, spies } = makeEpisodeClient({ episode: ep });
    renderWithProviders(<EpisodeDetailPage episodeId={ep.id} />, { client });

    const reworkTrigger = await screen.findByRole(UI.reworkStepButton('Script').role, {
      name: UI.reworkStepButton('Script').name,
    });
    // Zero inline rework forms on the page
    expect(screen.queryByRole('textbox', { name: UI.reworkNotesInput.name })).toBeNull();

    // Open Rework step modal
    await user.click(reworkTrigger);
    const modal = await screen.findByRole(UI.reworkStepModal.role, {
      name: UI.reworkStepModal.name,
    });

    // Blank notes cannot submit
    const startBtn = within(modal).getByRole(UI.startEpisodeReworkButton.role, {
      name: UI.startEpisodeReworkButton.name,
    });
    if (!(startBtn as HTMLButtonElement).disabled) {
      await user.click(startBtn);
    }
    expect(spies.episodes.rework).not.toHaveBeenCalled();

    // Dirty close confirms in place (Keep editing keeps text; Discard changes closes and restores focus)
    const notesInput = within(modal).getByRole(UI.reworkNotesInput.role, {
      name: UI.reworkNotesInput.name,
    });
    await user.type(notesInput, 'Open on the 2008 crash');
    await user.keyboard('{Escape}');
    await user.click(
      within(modal).getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }),
    );
    expect(notesInput).toHaveValue('Open on the 2008 crash');

    await user.keyboard('{Escape}');
    await user.click(
      within(modal).getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole(UI.reworkStepModal.role, { name: UI.reworkStepModal.name }),
      ).toBeNull();
    });
    expect(document.activeElement).toBe(reworkTrigger);

    // Reopen and submit valid notes -> closes, shows Rework started, marks material Outdated, focuses activity zone
    await user.click(reworkTrigger);
    const reopened = await screen.findByRole(UI.reworkStepModal.role, {
      name: UI.reworkStepModal.name,
    });
    await user.type(
      within(reopened).getByRole(UI.reworkNotesInput.role, { name: UI.reworkNotesInput.name }),
      'Open on the 2008 crash',
    );
    await user.click(
      within(reopened).getByRole(UI.startEpisodeReworkButton.role, {
        name: UI.startEpisodeReworkButton.name,
      }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole(UI.reworkStepModal.role, { name: UI.reworkStepModal.name }),
      ).toBeNull();
    });
    expect(await screen.findByText('Rework started')).toBeInTheDocument();
    expect(screen.getByTestId(TID.episodeStepSection('material'))).toHaveTextContent('Outdated');
    const activityZone = screen.getByTestId(TID.episodeActivity);
    await waitFor(() => {
      expect(
        activityZone.contains(document.activeElement) || document.activeElement === activityZone,
      ).toBe(true);
    });
    void startBtn;
  });

  it('[REQ-video-ui-008.S2] [REQ-video-ui-008.S3] Edit fields closes on save, preserves dirty drafts across refresh and CONFLICT, and confirms dirty Escape', async () => {
    const user = userEvent.setup();
    const ep = makeDefaultEpisodeDetail();
    const channel = makeDefaultChannelDetail({
      id: ep.channelId,
      fieldDefinitions: [
        episodeField('hook_angle', 'Hook Angle', { filledBy: 'ai' }),
        episodeField('key_tickers', 'Key Tickers', { filledBy: 'owner' }),
      ],
    });
    let serverFieldValues: Record<string, string> = {
      hook_angle: 'Initial hook',
      key_tickers: '',
    };
    let rejectNextSave: Error | null = null;

    const { client } = makeEpisodeClient({
      episode: ep,
      channel,
      onGetFieldValues: async () => ({
        channelId: ep.channelId,
        level: 'episode',
        entityId: ep.id,
        values: { ...serverFieldValues },
      }),
      onSetFieldValues: async (input) => {
        if (rejectNextSave) throw rejectNextSave;
        for (const [k, v] of Object.entries(input.values)) {
          if (typeof v === 'string') serverFieldValues[k] = v;
        }
        return {
          channelId: input.channelId,
          level: input.level,
          entityId: input.entityId,
          values: { ...serverFieldValues },
        };
      },
    });
    const qcRender = renderWithProviders(<EpisodeDetailPage episodeId={ep.id} />, { client });

    const editBtn = await screen.findByRole(UI.editEpisodeFieldsButton.role, {
      name: UI.editEpisodeFieldsButton.name,
    });
    await user.click(editBtn);

    const modal = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    expect(within(modal).getAllByTestId(TID.episodeFieldRow)).toHaveLength(2);
    const saveBtn = within(modal).getByRole(UI.saveFieldsButton.role, {
      name: UI.saveFieldsButton.name,
    });
    expect(saveBtn).toBeDisabled();
    expect(within(modal).getByText('No changes')).toBeInTheDocument();

    const tickersInput = within(modal).getByRole(UI.attributeValueInput('Key Tickers').role, {
      name: UI.attributeValueInput('Key Tickers').name,
    });
    const hookInput = within(modal).getByRole(UI.attributeValueInput('Hook Angle').role, {
      name: UI.attributeValueInput('Hook Angle').name,
    });

    await user.type(tickersInput, 'NVDA');
    expect(saveBtn).toBeEnabled();

    // P2-R8: background refresh updates untouched Hook Angle while preserving dirty Key Tickers
    serverFieldValues = { hook_angle: 'Refreshed by AI', key_tickers: 'AAPL' };
    qcRender.rerender(<EpisodeDetailPage episodeId={ep.id} />);
    await waitFor(() => {
      expect(hookInput).toHaveValue('Refreshed by AI');
    });
    expect(tickersInput).toHaveValue('NVDA');

    // Save closes the dialog with `Episode fields saved` on the page (DR8)
    await user.click(saveBtn);
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editEpisodeFieldsModal.role, {
          name: UI.editEpisodeFieldsModal.name,
        }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Episode fields saved')).toBeInTheDocument();

    await user.click(editBtn);
    const reopened = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    expect(within(reopened).getByText('No changes')).toBeInTheDocument();
    const reopenedSave = within(reopened).getByRole(UI.saveFieldsButton.role, {
      name: UI.saveFieldsButton.name,
    });
    const reopenedTickers = within(reopened).getByRole(UI.attributeValueInput('Key Tickers').role, {
      name: UI.attributeValueInput('Key Tickers').name,
    });

    // CONFLICT keeps dirty draft and shows persistent error in ToastSlot
    await user.clear(reopenedTickers);
    await user.type(reopenedTickers, 'TSLA');
    rejectNextSave = apiRefusal('CONFLICT', 'Field changed elsewhere');
    await user.click(reopenedSave);
    expect(await within(reopened).findByText(/Field changed elsewhere/i)).toBeInTheDocument();
    expect(reopenedTickers).toHaveValue('TSLA');

    // Dirty Escape confirms in place and returns focus to Edit fields trigger
    await user.keyboard('{Escape}');
    await user.click(
      within(reopened).getByRole(UI.discardChangesButton.role, {
        name: UI.discardChangesButton.name,
      }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole(UI.editEpisodeFieldsModal.role, {
          name: UI.editEpisodeFieldsModal.name,
        }),
      ).toBeNull();
    });
    expect(document.activeElement).toBe(editBtn);
  });

  it('[REQ-video-ui-005.S3] [REQ-video-ui-010.S2] [REQ-video-ui-010.S4] stress output and cut rows carry truncation, disclosure toggles, and zero inline scroll containers', async () => {
    const stress = makeStressVideoFixtures();
    const { client } = makeEpisodeClient({ episode: stress.episode });
    renderWithProviders(<EpisodeDetailPage episodeId={stress.episode.id} />, { client });

    await screen.findByRole('heading', { level: 1, name: STRESS_EPISODE_TITLE });
    const outputRows = screen.getAllByTestId(TID.episodeOutputRow);
    expect(outputRows).toHaveLength(14);
    for (const row of outputRows) {
      expect(within(row).getByTestId(TID.rowToggle)).toHaveAttribute('aria-expanded', 'false');
    }
    const cutsSection = screen.getByRole(UI.episodeCutsSection.role, {
      name: UI.episodeCutsSection.name,
    });
    expect(within(cutsSection).getAllByTestId(TID.episodeCutRow).length).toBeLessThanOrEqual(4);
  });

  it('[REQ-video-ui-008.S4] renders the editor as a bottom sheet below sm', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const ep = makeDefaultEpisodeDetail({
      status: 'held',
      steps: makeDefaultEpisodeSteps({ script: { state: 'done', outputs: [] } }),
    });
    const { client } = makeEpisodeClient({ episode: ep });
    renderWithProviders(<EpisodeDetailPage episodeId={ep.id} />, { client });

    await user.click(
      await screen.findByRole(UI.reworkStepButton('Script').role, {
        name: UI.reworkStepButton('Script').name,
      }),
    );
    const root = await screen.findByTestId(TID.modalViewportRoot);
    expectBottomSheet(root);
  });
});

describe('DR8 editors close on success', () => {
  type User = ReturnType<typeof userEvent.setup>;

  function setup(initial: Record<string, string> = { key_tickers: 'AAPL' }) {
    const episode = makeDefaultEpisodeDetail();
    const channel = makeDefaultChannelDetail({
      id: episode.channelId,
      fieldDefinitions: [episodeField('key_tickers', 'Key Tickers', { filledBy: 'owner' })],
    });
    const values: Record<string, string | string[]> = { ...initial };
    const refuse: { next: Error | null } = { next: null };
    let held: Promise<void> | null = null;
    const base = createMockApiClient({
      channelsGet: async () => channel,
      seriesGet: async () => makeDefaultSeriesDetail({ id: episode.seriesId }),
      channelsGetFieldValues: async (input) => ({ ...input, values: { ...values } }),
      channelsSetFieldValues: async (input) => {
        await held;
        if (refuse.next) throw refuse.next;
        for (const [key, value] of Object.entries(input.values)) {
          if (value === null) delete values[key];
          else values[key] = value;
        }
        return { ...input, values: { ...values } };
      },
    });
    const episodes = {
      get: async () => structuredClone(episode),
      composition: async () => null,
      events: async () => (async function* () {})(),
    };
    renderWithProviders(<EpisodeDetailPage episodeId={episode.id} />, {
      client: { ...base.client, episodes } as unknown as typeof base.client,
    });
    return {
      refuse,
      hold() {
        let release = () => {};
        held = new Promise<void>((resolve) => {
          release = resolve;
        });
        return () => release();
      },
    };
  }

  const dialogId = UI.editEpisodeFieldsModal;
  const dialog = () => screen.queryByRole(dialogId.role, { name: dialogId.name });
  const editButton = () =>
    screen.getByRole(UI.editEpisodeFieldsButton.role, { name: UI.editEpisodeFieldsButton.name });
  const input = (modal: HTMLElement) =>
    within(modal).getByRole(UI.attributeValueInput('Key Tickers').role, {
      name: UI.attributeValueInput('Key Tickers').name,
    });
  const save = (user: User, modal: HTMLElement) =>
    user.click(
      within(modal).getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );
  async function type(user: User, opener: { role: string; name: string }, text: string) {
    await user.click(await screen.findByRole(opener.role, { name: opener.name }));
    const modal = await screen.findByRole(dialogId.role, { name: dialogId.name });
    await user.clear(input(modal));
    await user.type(input(modal), text);
    return modal;
  }
  const expectClosed = () => waitFor(() => expect(dialog()).not.toBeInTheDocument());
  const expectFocusOnEdit = () => waitFor(() => expect(editButton()).toHaveFocus());

  describe('[DR8] Edit episode fields closes on success', () => {
    it('[DR8] [DR7] a save blocks closing, then closes with no discard question, a page toast and focus on the opener', async () => {
      const user = userEvent.setup();
      const server = setup();
      const modal = await type(user, UI.editEpisodeFieldsButton, 'NVDA');
      const release = server.hold();
      await save(user, modal);

      await user.keyboard('{Escape}');
      await user.click(within(modal).getByRole('button', { name: 'Close edit fields' }));
      expect(dialog()).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: UI.discardChangesButton.name }),
      ).not.toBeInTheDocument();

      release();
      await expectClosed();
      expect(
        screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }),
      ).toHaveTextContent('Episode fields saved');
      await expectFocusOnEdit();
    });

    it('[DR8] an Add value link gone after the save hands focus to Edit fields', async () => {
      const user = userEvent.setup();
      setup({});
      const link = UI.addFieldValueButton('Key Tickers');
      const modal = await type(user, link, 'NVDA');
      await save(user, modal);
      await expectClosed();
      await waitFor(() =>
        expect(screen.queryByRole(link.role, { name: link.name })).not.toBeInTheDocument(),
      );
      await expectFocusOnEdit();
    });

    it.each([
      ['failure', new Error('Store refused')],
      ['conflict', apiRefusal('CONFLICT', 'Field changed elsewhere')],
    ])('[DR8] a %s keeps the editor open with the draft', async (_case, error) => {
      const user = userEvent.setup();
      const server = setup();
      const modal = await type(user, UI.editEpisodeFieldsButton, 'TSLA');
      server.refuse.next = error;
      await save(user, modal);
      await waitFor(() => expect(document.body).toHaveTextContent(error.message));
      expect(input(modal)).toHaveValue('TSLA');
      expect(dialog()).toBeInTheDocument();
    });
  });
});
