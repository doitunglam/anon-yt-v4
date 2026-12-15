import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import type { AgentEvent } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
 * REQ-video-016 M2, REQ-video-018 M1: the composition `episodes.composition` returns is only
 * reachable once the run has passed the composition step (`cut-renders`) or finished. The page
 * holds one `episodes.get` query and one `episodes.composition` query; every server read the page
 * makes has to leave the composition as fresh as the detail it just recorded, whatever moved the
 * run — the owner's approval followed by a resume, a rework re-run, a retry after a failure — and
 * not only the reads that happen to remember to ask for it.
 *
 * The cases below all end the same way: a state the page only learns by re-reading `episodes.get`
 * while the composition has changed underneath it, so the preview has to appear without a reload.
 */

const RUN_ID = 'run_ep_resume';

function makeEpisode(overrides: Partial<FakeEpisodeDetail> = {}): FakeEpisodeDetail {
  const now = '2026-11-30T12:00:00.000Z';
  return {
    id: 'ep_approve_resume',
    seriesId: 'se_1',
    channelId: 'ch_1',
    order: 1,
    title: 'The 2008 Liquidity Freeze',
    question: 'Why did repo markets freeze?',
    pitch: 'Trace the collateral chain.',
    status: 'held',
    linePosition: null,
    currentStep: 'script',
    activeRunId: RUN_ID,
    failedTask: null,
    failedError: null,
    checklistExhausted: false,
    topic: { seriesPlanStatus: 'approved' },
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

/** The 30 fps composition an episode has once `cut-renders` exists (REQ-video-016 M1). */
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
          anchors: [],
        },
      },
    ],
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

function stepEvent(seq: number): AgentEvent {
  return {
    type: 'step',
    runId: RUN_ID,
    seq,
    traceId: 'trace_ep_resume',
    ts: new Date().toISOString(),
    node: 'episode.assembly.video',
  } as unknown as AgentEvent;
}

describe('EpisodeDetailPage re-reads the composition after an owner-triggered resume (REQ-video-016.S2)', () => {
  it('[REQ-video-016.S2] approving the last held gate shows the preview once the resumed run reaches Done, with no reload and no live stream ever opened', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(makeEpisode(), options);
    const { client } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_approve_resume" />, client);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
    });
    expect(screen.queryByTestId('episode-player')).toBeNull();

    // The owner approves the held `Script` gate. The server releases the hold, admits the episode
    // again and the resumed run runs `material` (which writes `cut-renders`) and `assembly`, so the
    // episode is Done before the page ever renders the `producing` state the SSE consumer needs:
    // the only read that sees it move is the `waiting` poll.
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(screen.getByText('Output approved')).toBeInTheDocument();
    });
    server.setEpisode({
      status: 'done',
      currentStep: null,
      steps: ALL_DONE_STEPS,
    });
    options.compositionProps = composition('$3.4B');

    // The page learns about the finish from the 1 s poll it keeps while the episode is `waiting`.
    await waitFor(
      () => {
        expect(document.querySelector('span[data-status="done"]')?.textContent).toBe('Done');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId('episode-player')).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    // The page never opened a live stream for the resumed run, exactly as in the journey: it
    // learned about the finish from its own re-read of `episodes.get`.
    expect(server.subscriptions()).toHaveLength(0);
  }, 20_000);

  it('[REQ-video-016.S2] the preview appears when the resumed run holds at the assembly gate, before Done and without a live stream', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(makeEpisode(), options);
    const { client } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_approve_resume" />, client);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
    });

    // The resumed run passes `material` — the step that writes `cut-renders` — and holds at the
    // `assembly` gate for the owner's `Video`. The composition exists now, while the run is only
    // paused: the preview belongs on the page the moment the state that produced it is read.
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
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
        expect(document.querySelector('span[data-status="held"]')?.textContent).toBe(
          'Held for review',
        );
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId('episode-player')).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    expect(server.subscriptions()).toHaveLength(0);
  }, 20_000);

  it('[REQ-video-016.S2] reworking a started step re-reads the composition the re-run writes, without a reload', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: composition('$3.4B'),
    };
    const server = createFakeEpisodeServer(
      makeEpisode({ status: 'done', currentStep: null, steps: ALL_DONE_STEPS }),
      options,
    );
    const { client } = createFakeEpisodeApiClient(server);
    renderWithClient(<EpisodeDetailPage episodeId="ep_approve_resume" />, client);

    // The finished episode shows the composition it finished with.
    await waitFor(() => {
      expect(screen.getByTestId('episode-player')).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();

    // The owner reworks the `script` step with a note: the run is queued again and re-runs
    // `material`, which composes a new set of renders.
    const scriptCard = document.querySelector('li[data-step="script"]') as HTMLElement;
    fireEvent.change(within(scriptCard).getByLabelText('Rework Script'), {
      target: { value: 'Say where the collateral came from' },
    });
    fireEvent.click(within(scriptCard).getByRole('button', { name: 'Start' }));
    await waitFor(() => {
      expect(screen.getByText('Rework started')).toBeInTheDocument();
    });

    // The re-run passes `material` again and composes a new set of renders, then finishes.
    // The page first has to commit the queued state the rework left it in (it re-reads the server
    // right after the action), otherwise the two states below land in one render and the page has
    // nothing new to re-read the composition for.
    await waitFor(
      () => {
        expect(document.querySelector('span[data-status="waiting"]')).not.toBeNull();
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
        expect(document.querySelector('span[data-status="producing"]')).not.toBeNull();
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
      makeEpisode({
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
    renderWithClient(<EpisodeDetailPage episodeId="ep_approve_resume" />, client);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    });
    expect(screen.queryByTestId('episode-player')).toBeNull();

    // The owner retries; the retried run reaches `assembly` again and finishes.
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText('Episode retrying')).toBeInTheDocument();
    });
    server.setEpisode({ status: 'done', currentStep: null, steps: ALL_DONE_STEPS });
    options.compositionProps = composition('$3.4B');

    // The page learns about the finish from the 1 s poll it keeps while the episode is `waiting`.
    await waitFor(
      () => {
        expect(document.querySelector('span[data-status="done"]')?.textContent).toBe('Done');
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId('episode-player')).toBeInTheDocument();
    });
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
  }, 20_000);

  it('[REQ-video-016.S2] a live run that pauses at the assembly gate shows the composition the pause produced', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const options: { compositionProps?: Record<string, unknown> | null } = {
      compositionProps: null,
    };
    const server = createFakeEpisodeServer(
      makeEpisode({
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
    renderWithClient(<EpisodeDetailPage episodeId="ep_approve_resume" />, client);

    await waitFor(() => {
      expect(server.subscriptions().length).toBeGreaterThanOrEqual(1);
    });

    // The run writes `cut-renders`, holds at the assembly gate for the owner's `Video`, and the
    // page reconnects: the replayed step event is followed by the pause, and the page re-reads the
    // detail to find the run no longer producing. The composition it re-reads then is the one the
    // pause needs on screen.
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
        expect(document.querySelector('span[data-status="held"]')?.textContent).toBe(
          'Held for review',
        );
      },
      { timeout: 5_000 },
    );
    await waitFor(() => {
      expect(screen.getByTestId('episode-player')).toBeInTheDocument();
    });
  }, 20_000);
});
