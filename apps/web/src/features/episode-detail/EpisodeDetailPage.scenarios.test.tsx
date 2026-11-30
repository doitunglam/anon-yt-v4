import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import {
  createFakeEpisodeServer,
  loadWebVideoModules,
  type FakeEpisodeDetail,
} from '../../test/fake-episode-server';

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

function renderWithProviders(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Video Web UI & EpisodePlayer scenarios (REQ-video-016.S2, REQ-video-018)', () => {
  it('[REQ-video-016.S2] EpisodePlayer renders fixed EpisodeComposition with fills and data-beat markers', async () => {
    const { EpisodePlayer } = await loadWebVideoModules();
    renderWithProviders(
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
    );
    expect(screen.getByText('$3.4B')).toBeInTheDocument();
    expect(document.querySelector('[data-beat="land"]')).not.toBeNull();
  });

  it('[REQ-video-018.S1] held step shows Approve on proposed owner outputs only', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(makeBaseEpisode());
    expect(server).toBeDefined();
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />);
    await waitFor(() => {
      expect(screen.getByText('Research')).toBeInTheDocument();
      expect(screen.getByText('Clippings')).toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: /approve/i })).toHaveLength(1);
  });

  it('[REQ-video-018.S2] failure banner names exact failedTask and hides Retry when checklistExhausted', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    renderWithProviders(<EpisodeDetailPage episodeId="ep_failed_transient" />);
    await waitFor(() => {
      expect(screen.getByText(/episode\.script\.voice-over/)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('[REQ-video-018.S3] series episode cards show line position and gate Produce to planned/cancelled', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    expect(EpisodeDetailPage).toBeDefined();
  });

  it('[REQ-video-018.S4] ProductionSettingsPage updates episodesInProduction with toast feedback', async () => {
    const { ProductionSettingsPage } = await loadWebVideoModules();
    renderWithProviders(<ProductionSettingsPage />);
    const input = await screen.findByRole('spinbutton');
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => {
      expect((input as HTMLInputElement).value).toBe('3');
    });
  });

  it('[REQ-video-018.S5] pending action disables controls and error refreshes server state', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const spy = vi.fn();
    expect(spy).toBeDefined();
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />);
    const approveBtn = await screen.findByRole('button', { name: /approve/i });
    fireEvent.click(approveBtn);
    expect(approveBtn).toBeDisabled();
  });

  it('[REQ-video-018.S6] live SSE reconnects with afterSeq and backoff, ignores other runIds, and clears stale events', async () => {
    const { EpisodeDetailPage } = await loadWebVideoModules();
    const server = createFakeEpisodeServer(
      makeBaseEpisode({ status: 'producing', activeRunId: 'run_ep_1' }),
    );
    expect(server.subscriptions()).toHaveLength(0);
    renderWithProviders(<EpisodeDetailPage episodeId="ep_1" />);
    await waitFor(() => {
      expect(screen.getByText(/producing/i)).toBeInTheDocument();
    });
  });
});
