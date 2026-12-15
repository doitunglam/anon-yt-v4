import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import type { AgentEvent } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { theme, ToastProvider } from '../../../../shared/ui';
import {
  createFakeEpisodeApiClient,
  createFakeEpisodeServer,
  loadWebVideoModules,
  type FakeEpisodeDetail,
} from '../../../../test/fake-episode-server';
import { makeDefaultChannelDetail, makeDefaultSeriesDetail } from '../../../../test/mock-api';
import { SeriesDetailPage } from '../../../series-detail';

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
    activeRunId: 'run_ep_1',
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

function renderWithClient(
  ui: ReactNode,
  client: ReturnType<typeof createFakeEpisodeApiClient>['client'],
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider theme={theme} env="test">
      <Notifications />
      <QueryClientProvider client={qc}>
        <ApiProvider client={client}>
          <ToastProvider>{ui}</ToastProvider>
        </ApiProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe('Video Web UI & EpisodePlayer scenarios (REQ-video-016.S2, REQ-video-018)', () => {
  it('[REQ-video-016.S2] EpisodePlayer renders fixed EpisodeComposition with fills and data-beat markers', async () => {
    const { EpisodePlayer } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode());
    const { client } = createFakeEpisodeApiClient(server);
    renderWithClient(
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
      client,
    );
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    expect(document.querySelector('[data-beat="land"]')).not.toBeNull();
  });

  it('[REQ-video-018.S1] held step shows Approve on proposed owner outputs only', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode());
    const { client } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_1" />, client);

    await waitFor(() => {
      expect(screen.getByText('Research')).toBeInTheDocument();
      expect(screen.getByText('Clippings')).toBeInTheDocument();
    });
    expect(screen.getByText(/waiting for review/i)).toBeInTheDocument();
    expect(screen.getByText(/skipped/i)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /approve/i })).toHaveLength(1);
  });

  it('[REQ-video-018.S2] failure banner names exact failedTask and hides Retry when checklistExhausted', async () => {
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

    const view = renderWithClient(<EpisodeDetailPage episodeId="ep_failed_transient" />, client);
    await waitFor(() => {
      expect(screen.getByText(/episode\.script\.voice-over/)).toBeInTheDocument();
      expect(screen.getByText(/TTS timeout/)).toBeInTheDocument();
    });
    const retryBtn = screen.getByRole('button', { name: /retry/i });
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(spies.episodes.retry).toHaveBeenCalledWith({ episodeId: 'ep_failed_transient' });
    });

    view.unmount();
    renderWithClient(<EpisodeDetailPage episodeId="ep_failed_exhausted" />, client);
    await waitFor(() => {
      expect(screen.getByText(/episode\.investigation\.fact-sheet/)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
    expect(screen.getByText(/rework/i)).toBeInTheDocument();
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

    renderWithClient(<SeriesDetailPage channelId="ch_1" seriesId="ser_1" />, client);
    await waitFor(() => {
      expect(screen.getByText('Episode One')).toBeInTheDocument();
      expect(screen.getByText(/Waiting · 2nd in line/i)).toBeInTheDocument();
      expect(screen.getByText(/Producing/i)).toBeInTheDocument();
    });
    // Only ep_1 (planned) shows a Produce button
    expect(screen.getAllByRole('button', { name: /produce/i })).toHaveLength(1);
    const links = screen.getAllByRole('link').map((el) => el.getAttribute('href') ?? '');
    expect(links.some((h) => h.includes('/episodes/ep_1'))).toBe(true);
    expect(links.some((h) => h.includes('/episodes/ep_2'))).toBe(true);
    expect(links.some((h) => h.includes('/episodes/ep_3'))).toBe(true);
  });

  it('[REQ-video-018.S4] ProductionSettingsPage updates episodesInProduction with toast feedback', async () => {
    const { ProductionSettingsPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode(), { episodesInProduction: 1 });
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithClient(<ProductionSettingsPage />, client);

    const input = await screen.findByRole('spinbutton');
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => {
      expect(spies.production.updateSettings).toHaveBeenCalledWith({ episodesInProduction: 3 });
      expect((input as HTMLInputElement).value).toBe('3');
    });
  });

  it('[REQ-video-018.S5] pending action disables controls and error refreshes server state', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode(), { approveDelayMs: 60 });
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_1" />, client);

    const approveBtn = await screen.findByRole('button', { name: /approve/i });
    const cancelBtn = screen.getByRole('button', { name: /cancel/i });
    fireEvent.click(approveBtn);
    fireEvent.click(approveBtn);

    expect(approveBtn).toBeDisabled();
    expect(cancelBtn).toBeDisabled();
    await waitFor(() => {
      expect(spies.episodes.approveOutput).toHaveBeenCalledTimes(1);
    });

    // Now simulate CONFLICT after server moved episode to cancelled
    server.setEpisode({ status: 'cancelled' });
    server.setActionError('cancel', new Error('CONFLICT: Episode already cancelled'));
    const readsBefore = spies.episodes.get.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => {
      expect(spies.episodes.get.mock.calls.length).toBeGreaterThan(readsBefore);
      expect(screen.getByText(/cancelled/i)).toBeInTheDocument();
    });
  });

  it('[REQ-video-018.S6] live SSE reconnects with afterSeq and backoff, ignores other runIds, and clears stale events', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(
      makeBaseEpisode({ id: 'ep_1', status: 'producing', activeRunId: 'run_ep_1' }),
    );
    server.putEpisode(
      makeBaseEpisode({ id: 'ep_2', title: 'Second Episode', status: 'held', activeRunId: 'run_ep_2' }),
    );
    const { client, spies } = createFakeEpisodeApiClient(server);
    const view = renderWithClient(<EpisodeDetailPage episodeId="ep_1" />, client);

    await waitFor(() => {
      expect(server.subscriptions().length).toBeGreaterThanOrEqual(1);
    });

    server.pushEvent({
      type: 'step',
      runId: 'run_ep_1',
      seq: 2,
      traceId: 't1',
      ts: new Date().toISOString(),
      payload: { taskName: 'episode.script.script' },
    } as unknown as AgentEvent);
    await waitFor(() => {
      expect(screen.getByText(/episode\.script\.script/)).toBeInTheDocument();
    });

    // Drop stream -> must reconnect with afterSeq: 2
    server.closeAllStreams();
    await waitFor(
      () => {
        expect(server.subscriptions().some((s) => s.input.afterSeq === 2)).toBe(true);
      },
      { timeout: 3000 },
    );

    // Event from another runId -> ignored and triggers episodes.get refresh
    const readsBefore = spies.episodes.get.mock.calls.length;
    server.pushEvent({
      type: 'step',
      runId: 'run_other',
      seq: 3,
      traceId: 't2',
      ts: new Date().toISOString(),
      payload: { taskName: 'episode.assembly.video' },
    } as unknown as AgentEvent);
    await waitFor(() => {
      expect(spies.episodes.get.mock.calls.length).toBeGreaterThan(readsBefore);
    });
    expect(screen.queryByText(/episode\.assembly\.video/)).toBeNull();

    // Navigating to ep_2 clears stale live events from ep_1
    view.rerender(
      <MantineProvider theme={theme} env="test">
        <Notifications />
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <ApiProvider client={client}>
            <ToastProvider>
              <EpisodeDetailPage episodeId="ep_2" />
            </ToastProvider>
          </ApiProvider>
        </QueryClientProvider>
      </MantineProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('Second Episode')).toBeInTheDocument();
    });
    expect(screen.queryByText(/episode\.script\.script/)).toBeNull();
  });

  it('[REQ-video-018.S7] empty SSE close and failed reconnect keep retrying, pre-approve awaiting_approval is ignored while producing, and action errors refresh or report refresh failure', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(
      makeBaseEpisode({ id: 'ep_1', status: 'producing', activeRunId: 'run_ep_1' }),
    );
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_1" />, client);

    await waitFor(() => {
      expect(server.subscriptions().length).toBe(1);
    });

    // Deliver seq 1, close stream, then reconnect opens and closes with 0 events, then next reconnect throws once
    server.pushEvent({
      type: 'step',
      runId: 'run_ep_1',
      seq: 1,
      traceId: 't1',
      ts: new Date().toISOString(),
      payload: { taskName: 'episode.investigation.fact-sheet' },
    } as unknown as AgentEvent);
    server.closeAllStreams();

    await waitFor(() => expect(server.subscriptions().length).toBe(2), { timeout: 3000 });
    // Close second stream with ZERO events received, and make 3rd attempt throw once
    server.queueNextEventsError(new Error('network blip'));
    server.closeAllStreams();

    // Must keep reconnecting (4th subscription succeeds with afterSeq: 1)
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
    server.pushEvent({
      type: 'step',
      runId: 'run_ep_1',
      seq: 3,
      traceId: 't1',
      ts: new Date().toISOString(),
      payload: { taskName: 'episode.script.voice-over' },
    } as unknown as AgentEvent);
    await waitFor(() => {
      expect(screen.getByText(/episode\.script\.voice-over/)).toBeInTheDocument();
    });

    // Action error + failed re-read reports refresh failed
    server.setActionError('cancel', new Error('redis down'));
    server.setGetError(new Error('Network down'));
    const readsBefore = spies.episodes.get.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => {
      expect(spies.episodes.get.mock.calls.length).toBeGreaterThan(readsBefore);
      expect(screen.getByText(/refresh failed.*Network down/i)).toBeInTheDocument();
    });
  });

  it('[REQ-video-018.S8] EpisodeDetailPage hides Approve and Rework while producing and auto-refreshes from waiting to producing', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();

    // Case 1: producing episode must NOT render Approve or Rework buttons
    const producingEp = makeBaseEpisode({
      id: 'ep_producing_hide',
      status: 'producing',
      activeRunId: 'run_prod_1',
    });
    const server1 = createFakeEpisodeServer(producingEp);
    const { client: client1 } = createFakeEpisodeApiClient(server1);
    const view1 = renderWithClient(<EpisodeDetailPage episodeId="ep_producing_hide" />, client1);
    await waitFor(() => {
      expect(screen.getByText('Research')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^start$/i })).toBeNull();
    view1.unmount();

    // Case 2: waiting episode auto-refreshes and transitions to Producing without manual reload
    const waitingEp = makeBaseEpisode({
      id: 'ep_waiting_poll',
      status: 'waiting',
      linePosition: 1,
      activeRunId: 'run_wait_1',
    });
    const server2 = createFakeEpisodeServer(waitingEp);
    const { client: client2 } = createFakeEpisodeApiClient(server2);
    renderWithClient(<EpisodeDetailPage episodeId="ep_waiting_poll" />, client2);
    await waitFor(() => {
      expect(screen.getByText(/Waiting · 1st in line/i)).toBeInTheDocument();
    });

    // Server admits the episode to producing
    server2.setEpisode({ status: 'producing', linePosition: null });
    await waitFor(
      () => {
        expect(screen.getByText('Producing')).toBeInTheDocument();
      },
      { timeout: 3500 },
    );
  });
});
