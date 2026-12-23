import { describe, expect, it } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createControlledEventStream, createMockApiClient } from '../../../../test/mock-api';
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

describe('JobDetailPage error wording', () => {
  const reason = async (): Promise<never> => {
    throw new Error('API is down');
  };

  it('says the job could not be loaded, with the reason', async () => {
    const { client } = createMockApiClient({ jobsGet: reason });

    renderWithProviders(<JobDetailPage runId="run-load" />, { client });

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Could not load job: API is down$/);
  });

  it('says the job could not be cancelled, with the reason', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsEvents: async () => stream.iterable,
      jobsCancel: reason,
    });

    renderWithProviders(<JobDetailPage runId="run-cancel" />, { client });
    act(() => {
      stream.push({
        runId: 'run-cancel',
        seq: 0,
        traceId: 'trace-c',
        ts: '2026-11-29T10:00:00Z',
        type: 'running',
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    // The failure toast carries the same words, so look for the alert on the page.
    const message = await screen.findByText('Could not cancel job: API is down', {
      selector: '.mantine-Alert-message',
    });
    // The alert holds the message alone: no second title beside it.
    expect(message.closest('[role="alert"]')).toHaveTextContent(
      /^Could not cancel job: API is down$/,
    );
  });

  it('says the decision could not be submitted, with the reason', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsEvents: async () => stream.iterable,
      jobsApprove: reason,
    });

    renderWithProviders(<JobDetailPage runId="run-decide" />, { client });
    act(() => {
      stream.push({
        runId: 'run-decide',
        seq: 0,
        traceId: 'trace-a',
        ts: '2026-11-29T10:00:00Z',
        type: 'awaiting_approval',
        prompt: 'Approve the draft?',
        interruptId: 'int-1',
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Approve' }));

    const message = await screen.findByText('Could not submit decision: API is down', {
      selector: '.mantine-Alert-message',
    });
    // The alert holds the message alone: no second title beside it.
    expect(message.closest('[role="alert"]')).toHaveTextContent(
      /^Could not submit decision: API is down$/,
    );
  });
});
