import type { AgentEvent } from '@aio/contract';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import {
  createFakeEpisodeApiClient,
  createFakeEpisodeServer,
  loadWebVideoModules,
  type FakeEpisodeDetail,
} from '../../../../test/fake-episode-server';
import { makeDefaultChannelDetail, makeDefaultSeriesDetail } from '../../../../test/mock-api';
import { apiRefusal } from '../../../../test/api-error';
import { renderWithProviders } from '../../../../test/render';
import { SeriesDetailPage } from '../../../series-detail';

const RUN_ID = 'run_ep_1';

function makeBaseEpisode(overrides: Partial<FakeEpisodeDetail> = {}): FakeEpisodeDetail {
  const now = '2026-11-30T12:00:00.000Z';
  return {
    id: 'ep_1',
    seriesId: 'se_1',
    channelId: 'ch_1',
    order: 1,
    title: 'The 2008 Liquidity Freeze',
    question: 'Why did repo markets freeze?',
    pitch: 'Trace the collateral chain.',
    status: 'held',
    linePosition: null,
    currentStep: 'investigation',
    activeRunId: RUN_ID,
    failedTask: null,
    failedError: null,
    checklistExhausted: false,
    topic: { seriesPlanStatus: 'approved' },
    steps: [
      {
        step: 'investigation',
        state: 'held',
        round: 0,
        outputs: [
          {
            id: 'out_research',
            episodeId: 'ep_1',
            outputTypeId: 'ot_research',
            step: 'investigation',
            kind: 'fact-sheet',
            name: 'Research',
            approver: 'owner',
            status: 'proposed',
            approvedBy: null,
            content: { focalPoint: 'Repo collateral', facts: [] },
            reviewRun: { passed: true, rounds: [] },
            checklist: ['Facts cite primary sources'],
            note: null,
          },
          {
            id: 'out_clippings',
            episodeId: 'ep_1',
            outputTypeId: 'ot_clippings',
            step: 'investigation',
            kind: 'clippings',
            name: 'Clippings',
            approver: 'agent',
            status: 'skipped',
            approvedBy: null,
            content: null,
            reviewRun: null,
            checklist: [],
            note: 'Not built in Stage 4',
          },
        ],
      },
      { step: 'script', state: 'waiting', round: 0, outputs: [] },
      { step: 'material', state: 'waiting', round: 0, outputs: [] },
      { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
    ],
    cuts: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const ALL_DONE_STEPS: FakeEpisodeDetail['steps'] = [
  { step: 'investigation', state: 'done', round: 0, outputs: [] },
  { step: 'script', state: 'done', round: 0, outputs: [] },
  { step: 'material', state: 'done', round: 0, outputs: [] },
  { step: 'assembly', state: 'done', round: 0, outputs: [] },
];

function composition(fill: string) {
  return {
    fps: 30,
    width: 640,
    height: 360,
    durationInFrames: 66,
    chapters: [],
    cuts: [
      {
        cutId: 'cut_1',
        startFrame: 0,
        durationFrames: 36,
        version: {
          slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
          variants: ['default'],
          beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
        },
        use: {
          variant: 'default',
          fills: [{ slot: 'value', kind: 'figure', text: fill, refs: [] }],
          anchors: [{ beat: 'land', wordIndex: 0 }],
        },
      },
    ],
  };
}

function stepEvent(seq: number, node = 'episode.assembly.video', runId = RUN_ID): AgentEvent {
  return {
    type: 'step',
    runId,
    seq,
    traceId: 'trace_ep',
    ts: new Date().toISOString(),
    node,
  } as unknown as AgentEvent;
}

function completedEvent(seq: number, runId = RUN_ID): AgentEvent {
  return {
    type: 'completed',
    runId,
    seq,
    traceId: 'trace_ep',
    ts: new Date().toISOString(),
  } as unknown as AgentEvent;
}

describe('Video Web UI & EpisodePlayer scenarios (REQ-video-016.S2, REQ-video-018, REQ-video-ui-004)', () => {
  it('[REQ-video-016.S2] EpisodePlayer renders fixed EpisodeComposition with fills and data-beat markers', async () => {
    const { EpisodePlayer } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode());
    const { client } = createFakeEpisodeApiClient(server);
    const { container } = renderWithProviders(
      <EpisodePlayer
        initialFrame={50}
        props={{
          fps: 30,
          width: 640,
          height: 360,
          durationInFrames: 66,
          chapters: [],
          cuts: [
            {
              cutId: 'cut_2',
              startFrame: 36,
              durationFrames: 30,
              version: {
                slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
                variants: ['default'],
                beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.0 }],
              },
              use: {
                variant: 'default',
                fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
                anchors: [{ beat: 'land', wordIndex: 3 }],
              },
            },
          ],
        }}
      />,
      { client },
    );
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="land"]')).not.toBeNull();
  });

  it('[REQ-video-018.S1] held step shows Approve on proposed owner outputs only', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode());
    const { client } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, { client });

    await waitFor(() => {
      expect(screen.getByText('Research')).toBeInTheDocument();
      expect(screen.getByText('Clippings')).toBeInTheDocument();
    });
    expect(screen.getAllByText(/waiting for review/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/skipped/i)).toBeInTheDocument();
    expect(
      screen.getAllByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    ).toHaveLength(1);
  });

  it('[REQ-video-018.S2] [REQ-video-ui-004.S3] failure zone names exact failedTask and hides Retry when checklistExhausted', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const transientEp = makeBaseEpisode({
      id: 'ep_failed_transient',
      status: 'failed',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
      checklistExhausted: false,
    });
    const exhaustedEp = makeBaseEpisode({
      id: 'ep_failed_exhausted',
      status: 'failed',
      failedTask: 'episode.investigation.fact-sheet',
      failedError: 'Checklist exhausted after 3 rounds',
      checklistExhausted: true,
    });
    const server = createFakeEpisodeServer(transientEp);
    server.putEpisode(exhaustedEp);
    const { client, spies } = createFakeEpisodeApiClient(server);

    const view = renderWithProviders(<EpisodeDetailPage episodeId="ep_failed_transient" />, {
      client,
    });
    const failedCode = await screen.findByTestId(TID.episodeFailedTaskCode);
    expect(failedCode).toHaveTextContent('episode.script.voice-over');
    expect(screen.getByText(/TTS timeout/)).toBeInTheDocument();

    const retryBtn = screen.getByRole(UI.episodeRetryButton.role, {
      name: UI.episodeRetryButton.name,
    });
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(spies.episodes.retry).toHaveBeenCalledWith({ episodeId: 'ep_failed_transient' });
    });

    view.unmount();
    renderWithProviders(<EpisodeDetailPage episodeId="ep_failed_exhausted" />, { client });
    expect(await screen.findByTestId(TID.episodeFailedTaskCode)).toHaveTextContent(
      'episode.investigation.fact-sheet',
    );
    expect(
      screen.queryByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
    ).toBeNull();
    expect(screen.getByTestId(TID.episodeActivity)).toHaveTextContent(/rework/i);
  });

  it('[REQ-video-018.S3] series episode cards show line position and gate Produce to planned/cancelled', async () => {
    await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode());
    const { client } = createFakeEpisodeApiClient(server, {
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () =>
        makeDefaultSeriesDetail({
          id: 'ser_1',
          channelId: 'ch_1',
          planStatus: 'approved',
          episodes: [
            {
              id: 'ep_1',
              order: 1,
              title: 'Episode One',
              question: 'Q1?',
              pitch: 'P1',
              status: 'planned',
              linePosition: null,
            } as never,
            {
              id: 'ep_2',
              order: 2,
              title: 'Episode Two',
              question: 'Q2?',
              pitch: 'P2',
              status: 'waiting',
              linePosition: 2,
            } as never,
            {
              id: 'ep_3',
              order: 3,
              title: 'Episode Three',
              question: 'Q3?',
              pitch: 'P3',
              status: 'producing',
              linePosition: null,
            } as never,
          ],
        }),
    });

    renderWithProviders(<SeriesDetailPage channelId="ch_1" seriesId="ser_1" />, { client });
    await waitFor(() => {
      expect(screen.getByText('Episode One')).toBeInTheDocument();
      expect(screen.getByText(/Waiting · 2nd in line/i)).toBeInTheDocument();
      expect(screen.getByText(/Producing/i)).toBeInTheDocument();
    });
    expect(
      screen.getAllByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name }),
    ).toHaveLength(1);
    const links = screen.getAllByRole('link').map((el) => el.getAttribute('href') ?? '');
    expect(links.some((h) => h.includes('/episodes/ep_1'))).toBe(true);
    expect(links.some((h) => h.includes('/episodes/ep_2'))).toBe(true);
    expect(links.some((h) => h.includes('/episodes/ep_3'))).toBe(true);
  });

  it('[REQ-video-018.S4] ProductionSettingsPage updates episodesInProduction with toast feedback', async () => {
    const { ProductionSettingsPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode(), { episodesInProduction: 1 });
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithProviders(<ProductionSettingsPage />, { client });

    const input = await screen.findByRole('textbox', {
      name: UI.episodesInProductionInput.name,
    });
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.click(screen.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }));
    await waitFor(() => {
      expect(spies.production.updateSettings).toHaveBeenCalledWith({ episodesInProduction: 3 });
      expect((input as HTMLInputElement).value).toBe('3');
    });
  });

  it('[REQ-video-018.S5] [REQ-video-ui-004.S4] pending action disables controls and error refreshes server state', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode(), { approveDelayMs: 60 });
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, { client });

    const approveBtn = await screen.findByRole(UI.approveOutputButton.role, {
      name: UI.approveOutputButton.name,
    });
    const cancelBtn = screen.getByRole(UI.cancelEpisodeButton.role, {
      name: UI.cancelEpisodeButton.name,
    });
    fireEvent.click(approveBtn);
    fireEvent.click(approveBtn);

    expect(approveBtn).toBeDisabled();
    expect(cancelBtn).toBeDisabled();
    await waitFor(() => {
      expect(spies.episodes.approveOutput).toHaveBeenCalledTimes(1);
    });

    server.setEpisode({ status: 'cancelled' });
    server.setActionError('cancel', apiRefusal('CONFLICT', 'Episode already cancelled'));
    const readsBefore = spies.episodes.get.mock.calls.length;
    fireEvent.click(
      screen.getByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    );
    await waitFor(() => {
      expect(spies.episodes.get.mock.calls.length).toBeGreaterThan(readsBefore);
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'cancelled');
    });
  });

  it('[REQ-video-018.S6] [REQ-video-ui-004.S2] live SSE renders Timeline tasks without unrequested counts, reconnects with afterSeq and backoff, ignores other runIds, and clears stale events', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(
      makeBaseEpisode({ id: 'ep_1', status: 'producing', activeRunId: 'run_ep_1' }),
    );
    server.putEpisode(
      makeBaseEpisode({
        id: 'ep_2',
        title: 'Second Episode',
        status: 'held',
        activeRunId: 'run_ep_2',
      }),
    );
    const { client, spies } = createFakeEpisodeApiClient(server);
    const view = renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, { client });

    await waitFor(() => {
      expect(server.subscriptions().length).toBeGreaterThanOrEqual(1);
    });

    server.pushEvent(stepEvent(2, 'episode.script.script', 'run_ep_1'));
    const activity = await screen.findByTestId(TID.episodeActivity);
    await waitFor(() => {
      expect(within(activity).getByText('episode.script.script')).toBeInTheDocument();
    });
    expect(within(activity).getAllByTestId(TID.episodeActivityStep).length).toBeGreaterThanOrEqual(1);
    // Zero unrequested event counts
    expect(within(activity).queryByText(/\d+\s+step\s+events?\s+received/i)).toBeNull();

    // Drop stream -> shows Reconnecting to live updates… and reconnects with afterSeq: 2
    server.closeAllStreams();
    await waitFor(
      () => {
        expect(server.subscriptions().some((s) => s.input.afterSeq === 2)).toBe(true);
      },
      { timeout: 3000 },
    );

    // Event from another runId -> ignored and triggers episodes.get refresh
    const readsBefore = spies.episodes.get.mock.calls.length;
    server.pushEvent(stepEvent(3, 'episode.assembly.video', 'run_other'));
    await waitFor(() => {
      expect(spies.episodes.get.mock.calls.length).toBeGreaterThan(readsBefore);
    });
    expect(screen.queryByText(/episode\.assembly\.video/)).toBeNull();

    // Navigating to ep_2 clears stale live events from ep_1
    view.rerender(<EpisodeDetailPage episodeId="ep_2" />);
    await waitFor(() => {
      expect(screen.getByText('Second Episode')).toBeInTheDocument();
    });
    expect(screen.queryByText(/episode\.script\.script/)).toBeNull();
  });

  it('[REQ-video-018.S7] [REQ-video-ui-004.S2] [REQ-video-ui-004.S4] empty SSE close and failed reconnect keep retrying, pre-approve awaiting_approval is ignored while producing, and confirmed/errored refresh failures report clearly', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(
      makeBaseEpisode({ id: 'ep_1', status: 'producing', activeRunId: 'run_ep_1' }),
    );
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, { client });

    await waitFor(() => {
      expect(server.subscriptions().length).toBe(1);
    });

    server.pushEvent(stepEvent(1, 'episode.investigation.fact-sheet', 'run_ep_1'));
    server.closeAllStreams();

    await waitFor(() => expect(server.subscriptions().length).toBe(2), { timeout: 3000 });
    expect(screen.getByText('Reconnecting to live updates…')).toBeInTheDocument();
    server.queueNextEventsError(new Error('network blip'));
    server.closeAllStreams();

    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(3), {
      timeout: 5000,
    });

    // Replayed pre-approve awaiting_approval while producing must NOT stop live updates
    server.pushEvent({
      type: 'awaiting_approval',
      runId: 'run_ep_1',
      seq: 2,
      traceId: 't1',
      ts: new Date().toISOString(),
      payload: { step: 'investigation' },
    } as unknown as AgentEvent);
    server.pushEvent(stepEvent(3, 'episode.script.voice-over', 'run_ep_1'));
    await waitFor(() => {
      expect(screen.getByText('episode.script.voice-over')).toBeInTheDocument();
    });

    // Action error + failed re-read reports refresh failed
    server.setActionError('cancel', new Error('redis down'));
    server.setGetError(new Error('Network down'));
    const readsBefore = spies.episodes.get.mock.calls.length;
    fireEvent.click(
      screen.getByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    );
    await waitFor(() => {
      expect(spies.episodes.get.mock.calls.length).toBeGreaterThan(readsBefore);
      expect(screen.getByText(/refresh failed.*Network down/i)).toBeInTheDocument();
    });

    // Confirmed Retry whose follow-up re-read fails keeps "Episode retrying" and reports refresh failure
    server.setGetError(null);
    server.setEpisode({
      status: 'failed',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
      checklistExhausted: false,
    });
    const vRetry = renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />, { client });
    const retryBtn = await within(vRetry.container).findByRole(UI.episodeRetryButton.role, {
      name: UI.episodeRetryButton.name,
    });
    server.setGetError(new Error('Network down'));
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(screen.getByText(/Episode retrying, but refresh failed: Network down/i)).toBeInTheDocument();
    });
  });

  it('[REQ-video-018.S8] [REQ-video-ui-004.S1] hides Approve and Rework while producing and auto-refreshes from waiting to producing', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();

    const producingEp = makeBaseEpisode({
      id: 'ep_producing_hide',
      status: 'producing',
      activeRunId: 'run_prod_1',
    });
    const server1 = createFakeEpisodeServer(producingEp);
    const { client: client1 } = createFakeEpisodeApiClient(server1);
    const view1 = renderWithProviders(<EpisodeDetailPage episodeId="ep_producing_hide" />, {
      client: client1,
    });
    await waitFor(() => {
      expect(screen.getByText('Research')).toBeInTheDocument();
    });
    expect(
      screen.queryByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /^Rework /i })).toBeNull();
    view1.unmount();

    const waitingEp = makeBaseEpisode({
      id: 'ep_waiting_poll',
      status: 'waiting',
      linePosition: 1,
      activeRunId: 'run_wait_1',
    });
    const server2 = createFakeEpisodeServer(waitingEp);
    const { client: client2 } = createFakeEpisodeApiClient(server2);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_waiting_poll" />, { client: client2 });
    await waitFor(() => {
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Waiting · 1st in line');
    });

    server2.setEpisode({ status: 'producing', linePosition: null });
    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Producing');
      },
      { timeout: 3500 },
    );
  });

  // --- Consolidated from EpisodeDetailPage.approved-resume.test.tsx & EpisodeDetailPage.live-preview.test.tsx ---

  it('[REQ-video-016.S2] approving the last held gate shows the preview once the resumed run reaches Done, with no reload and no live stream ever opened', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(
      makeBaseEpisode({
        id: 'ep_approve_resume',
        currentStep: 'script',
        steps: [
          { step: 'investigation', state: 'done', round: 0, outputs: [] },
          {
            step: 'script',
            state: 'held',
            round: 0,
            outputs: [
              {
                id: 'out_script',
                episodeId: 'ep_approve_resume',
                outputTypeId: 'ot_script',
                step: 'script',
                kind: 'script',
                name: 'Script',
                approver: 'owner',
                status: 'proposed',
                approvedBy: null,
                content: { chapters: [] },
                reviewRun: { passed: true, rounds: [] },
                checklist: ['Every claim is sourced'],
                note: null,
              },
            ],
          },
          { step: 'material', state: 'waiting', round: 0, outputs: [] },
          { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
        ],
      }),
      options,
    );
    const { client } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_approve_resume" />, { client });

    await waitFor(() => {
      expect(
        screen.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
      ).toBeEnabled();
    });
    expect(screen.queryByTestId(TID.episodePlayerFrame)).toBeNull();

    fireEvent.click(
      screen.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    );
    await waitFor(() => {
      expect(screen.getByText('Output approved')).toBeInTheDocument();
    });
    server.setEpisode({
      status: 'done',
      currentStep: null,
      steps: ALL_DONE_STEPS,
    });
    options.compositionProps = composition('$3.4B');

    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'done');
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Done');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId(TID.episodePlayerFrame)).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    expect(server.subscriptions()).toHaveLength(0);
  }, 20_000);

  it('[REQ-video-016.S2] the preview appears when the resumed run holds at the assembly gate, before Done and without a live stream', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(
      makeBaseEpisode({
        id: 'ep_approve_resume',
        currentStep: 'script',
        steps: [
          { step: 'investigation', state: 'done', round: 0, outputs: [] },
          {
            step: 'script',
            state: 'held',
            round: 0,
            outputs: [
              {
                id: 'out_script',
                episodeId: 'ep_approve_resume',
                outputTypeId: 'ot_script',
                step: 'script',
                kind: 'script',
                name: 'Script',
                approver: 'owner',
                status: 'proposed',
                approvedBy: null,
                content: { chapters: [] },
                reviewRun: { passed: true, rounds: [] },
                checklist: ['Every claim is sourced'],
                note: null,
              },
            ],
          },
          { step: 'material', state: 'waiting', round: 0, outputs: [] },
          { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
        ],
      }),
      options,
    );
    const { client } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_approve_resume" />, { client });

    await waitFor(() => {
      expect(
        screen.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
      ).toBeEnabled();
    });

    fireEvent.click(
      screen.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    );
    await waitFor(() => {
      expect(screen.getByText('Output approved')).toBeInTheDocument();
    });
    server.setEpisode({
      status: 'held',
      currentStep: 'assembly',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'done', round: 0, outputs: [] },
        { step: 'material', state: 'done', round: 0, outputs: [] },
        { step: 'assembly', state: 'held', round: 0, outputs: [] },
      ],
    });
    options.compositionProps = composition('$3.4B');

    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'held');
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Waiting for review');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId(TID.episodePlayerFrame)).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    expect(server.subscriptions()).toHaveLength(0);
  }, 20_000);

  it('[REQ-video-016.S2] reworking a started step via Rework step modal re-reads the composition the re-run writes, without a reload', async () => {
    const user = userEvent.setup();
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: composition('$3.4B'),
    };
    const server = createFakeEpisodeServer(
      makeBaseEpisode({
        id: 'ep_approve_resume',
        status: 'done',
        currentStep: null,
        steps: ALL_DONE_STEPS,
      }),
      options,
    );
    const { client } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_approve_resume" />, { client });

    await waitFor(() => {
      expect(screen.getByTestId(TID.episodePlayerFrame)).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();

    // Open Rework step modal via Rework Script button
    await user.click(
      screen.getByRole(UI.reworkStepButton('Script').role, {
        name: UI.reworkStepButton('Script').name,
      }),
    );
    const modal = await screen.findByRole(UI.reworkStepModal.role, {
      name: UI.reworkStepModal.name,
    });
    await user.type(
      within(modal).getByRole(UI.reworkNotesInput.role, { name: UI.reworkNotesInput.name }),
      'Say where the collateral came from',
    );
    await user.click(
      within(modal).getByRole(UI.startEpisodeReworkButton.role, {
        name: UI.startEpisodeReworkButton.name,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText('Rework started')).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'waiting');
      },
      { timeout: 5_000 },
    );
    server.setEpisode({
      status: 'producing',
      currentStep: 'material',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'waiting', round: 0, outputs: [] },
        { step: 'material', state: 'running', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });
    options.compositionProps = composition('$9.1B');

    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'producing');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByText('$9.1B')).toBeInTheDocument();
    });
  }, 20_000);

  it('[REQ-video-016.S2] retrying a failed episode shows the preview the retried run writes, without a reload', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(
      makeBaseEpisode({
        id: 'ep_approve_resume',
        status: 'failed',
        currentStep: 'assembly',
        failedTask: 'episode.assembly.video',
        failedError: 'The renderer stopped',
        steps: [
          { step: 'investigation', state: 'done', round: 0, outputs: [] },
          { step: 'script', state: 'done', round: 0, outputs: [] },
          { step: 'material', state: 'done', round: 0, outputs: [] },
          { step: 'assembly', state: 'failed', round: 0, outputs: [] },
        ],
      }),
      options,
    );
    const { client } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_approve_resume" />, { client });

    await waitFor(() => {
      expect(
        screen.getByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
      ).toBeEnabled();
    });
    expect(screen.queryByTestId(TID.episodePlayerFrame)).toBeNull();

    fireEvent.click(
      screen.getByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
    );
    await waitFor(() => {
      expect(screen.getByText('Episode retrying')).toBeInTheDocument();
    });
    server.setEpisode({ status: 'done', currentStep: null, steps: ALL_DONE_STEPS });
    options.compositionProps = composition('$3.4B');

    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'done');
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Done');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId(TID.episodePlayerFrame)).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
  }, 20_000);

  it('[REQ-video-016.S2] a live run that pauses at the assembly gate shows the composition the pause produced', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(
      makeBaseEpisode({
        id: 'ep_approve_resume',
        status: 'producing',
        currentStep: 'assembly',
        steps: [
          { step: 'investigation', state: 'done', round: 0, outputs: [] },
          { step: 'script', state: 'done', round: 0, outputs: [] },
          { step: 'material', state: 'running', round: 0, outputs: [] },
          { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
        ],
      }),
      options,
    );
    const { client } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_approve_resume" />, { client });

    await waitFor(() => {
      expect(server.subscriptions().length).toBeGreaterThanOrEqual(1);
    });

    server.setEpisode({
      status: 'held',
      currentStep: 'assembly',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'done', round: 0, outputs: [] },
        { step: 'material', state: 'done', round: 0, outputs: [] },
        { step: 'assembly', state: 'held', round: 0, outputs: [] },
      ],
    });
    options.compositionProps = composition('$3.4B');
    server.pushEvent(stepEvent(2));
    server.pushEvent({
      type: 'awaiting_approval',
      runId: RUN_ID,
      seq: 3,
      traceId: 'trace_ep_resume',
      ts: new Date().toISOString(),
    } as unknown as AgentEvent);

    await waitFor(
      () => {
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'held');
        expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Waiting for review');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId(TID.episodePlayerFrame)).toBeInTheDocument();
    });
  }, 20_000);

  it('[REQ-video-016.S2] an episode that finishes on its own shows the preview without a reload', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(
      makeBaseEpisode({
        id: 'ep_live_preview',
        status: 'producing',
        currentStep: 'assembly',
        steps: [
          { step: 'investigation', state: 'done', round: 0, outputs: [] },
          { step: 'script', state: 'done', round: 0, outputs: [] },
          { step: 'material', state: 'running', round: 0, outputs: [] },
          { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
        ],
      }),
      options,
    );
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_live_preview" />, { client });

    await waitFor(() => {
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Producing');
    });
    expect(spies.episodes.composition.mock.results.length).toBeGreaterThan(0);
    expect(screen.queryByTestId(TID.episodePlayerFrame)).toBeNull();
    const readsBefore = spies.episodes.composition.mock.calls.length;

    server.setEpisode({
      status: 'done',
      currentStep: null,
      steps: ALL_DONE_STEPS,
    });
    options.compositionProps = composition('$3.4B');
    await waitFor(() => {
      expect(server.subscriptions().length).toBeGreaterThanOrEqual(1);
    });
    server.pushEvent(stepEvent(2, 'episode.assembly.video', RUN_ID));
    server.pushEvent(completedEvent(3, RUN_ID));

    await waitFor(() => {
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'done');
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Done');
    });
    await waitFor(() => {
      expect(spies.episodes.composition.mock.calls.length).toBeGreaterThan(readsBefore);
    });
    await waitFor(() => {
      expect(screen.getByTestId(TID.episodePlayerFrame)).toBeInTheDocument();
    });
    expect(
      screen.getByRole(UI.episodePreviewSection.role, { name: UI.episodePreviewSection.name }),
    ).toBeInTheDocument();
  });
});
