import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import type { AgentEvent } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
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

/**
 * REQ-video-016 M2, REQ-video-018 M1: `EpisodePlayer` renders the composition `episodes.composition`
 * returns, and the query `EpisodeDetailPage` reads it with is re-read when the server state moves —
 * not only after one of the owner's own actions. An episode that finishes on its own (a full-vibe
 * run, or the last owner approval of a held gate followed by a resume the page never asked for) has
 * to show its preview without a reload, so the finishing event has to refresh the composition.
 */

function makeEpisode(overrides: Partial<FakeEpisodeDetail> = {}): FakeEpisodeDetail {
  const now = '2026-11-30T12:00:00.000Z';
  return {
    id: 'ep_1',
    seriesId: 'se_1',
    channelId: 'ch_1',
    order: 1,
    title: 'The 2008 Liquidity Freeze',
    question: 'Why did repo markets freeze?',
    pitch: 'Trace the collateral chain.',
    status: 'producing',
    linePosition: null,
    currentStep: 'assembly',
    activeRunId: 'run_ep_1',
    failedTask: null,
    failedError: null,
    checklistExhausted: false,
    topic: { seriesPlanStatus: 'approved' },
    steps: [
      { step: 'investigation', state: 'done', round: 0, outputs: [] },
      { step: 'script', state: 'done', round: 0, outputs: [] },
      { step: 'material', state: 'running', round: 0, outputs: [] },
      { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
    ],
    cuts: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** The 30 fps composition an episode has once `cut-renders` exists (REQ-video-016 M1). */
const COMPOSITION = {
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
        beats: [{ name: 'land', anchor: 'none', timing: 'moderate', holdSec: 1.5 }],
      },
      use: {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
        anchors: [],
      },
    },
  ],
};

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

function stepEvent(seq: number): AgentEvent {
  return {
    type: 'step',
    runId: 'run_ep_1',
    seq,
    traceId: 'trace_ep_1',
    ts: new Date().toISOString(),
    node: 'episode.assembly.video',
  } as unknown as AgentEvent;
}

function completedEvent(seq: number): AgentEvent {
  return {
    type: 'completed',
    runId: 'run_ep_1',
    seq,
    traceId: 'trace_ep_1',
    ts: new Date().toISOString(),
  } as unknown as AgentEvent;
}

describe('EpisodeDetailPage live composition refreshes (REQ-video-016.S2)', () => {
  it('[REQ-video-016.S2] an episode that finishes on its own shows the preview without a reload', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(makeEpisode({ id: 'ep_live_preview' }), options);
    const { client, spies } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_live_preview" />, client);

    // While the material step is still running, `cut-renders` does not exist, so there is no
    // composition and no player (REQ-video-016 S1 returns null).
    await waitFor(() => {
      expect(screen.getByText('Producing')).toBeInTheDocument();
    });
    expect(await spies.episodes.composition.mock.results.length).toBeGreaterThan(0);
    expect(screen.queryByTestId('episode-player')).toBeNull();
    const readsBefore = spies.episodes.composition.mock.calls.length;

    // The run keeps going and finishes on its own: `assembly` renders the draft, then `finish`
    // commits. The owner clicks nothing after Produce, so only the streamed terminal event can
    // make the page re-read the composition.
    server.setEpisode({
      status: 'done',
      currentStep: null,
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'done', round: 0, outputs: [] },
        { step: 'material', state: 'done', round: 0, outputs: [] },
        { step: 'assembly', state: 'done', round: 0, outputs: [] },
      ],
    });
    options.compositionProps = COMPOSITION;
    await waitFor(() => {
      expect(server.subscriptions().length).toBeGreaterThanOrEqual(1);
    });
    server.pushEvent(stepEvent(2));
    server.pushEvent(completedEvent(3));

    // The page shows the finished episode, and the composition query was re-read on its own.
    await waitFor(() => {
      expect(screen.queryByText('Producing')).toBeNull();
    });
    expect(document.querySelector('span[data-status="done"]')?.textContent).toBe('Done');
    await waitFor(() => {
      expect(spies.episodes.composition.mock.calls.length).toBeGreaterThan(readsBefore);
    });
    await waitFor(() => {
      expect(screen.getByTestId('episode-player')).toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: 'Episode preview' })).toBeInTheDocument();
  });
});
