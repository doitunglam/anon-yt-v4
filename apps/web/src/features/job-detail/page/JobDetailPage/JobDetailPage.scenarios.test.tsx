import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { createMockApiClient } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { JobDetailPage } from './JobDetailPage';

describe('JobDetailPage title', () => {
  it('titles an episode run with the episode it produces', async () => {
    const { client } = createMockApiClient({
      jobsGet: async () => ({
        runId: 'run-ep',
        kind: 'episode',
        episodeId: 'ep_1',
        episodeTitle: 'Why rates rise',
        status: 'completed',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:00Z',
      }),
    });

    renderWithProviders(<JobDetailPage runId="run-ep" />, { client });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Episode production: Why rates rise' }),
    ).toBeInTheDocument();
  });
});
