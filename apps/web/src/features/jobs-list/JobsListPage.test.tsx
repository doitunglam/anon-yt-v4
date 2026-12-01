import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider } from '../../shared/api';
import { withMantine } from '../../test/mantine';
import { createMockApiClient } from '../../test/mock-api';
import { JobsListPage } from './JobsListPage';

describe('JobsListPage', () => {
  it('renders existing jobs and creates a new job from the prompt form', async () => {
    const user = userEvent.setup();
    const onSelectJob = vi.fn();
    const onJobCreated = vi.fn();

    const { client, spies } = createMockApiClient({
      jobsList: async () => [
        {
          runId: 'run-existing-1',
          status: 'completed',
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
      ],
      jobsCreate: async () => ({ runId: 'run-created-42' }),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      withMantine(
        <QueryClientProvider client={queryClient}>
          <ApiProvider client={client}>
            <JobsListPage onSelectJob={onSelectJob} onJobCreated={onJobCreated} />
          </ApiProvider>
        </QueryClientProvider>,
      ),
    );

    expect(await screen.findByText('run-existing-1')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Prompt'), 'Summarize the architecture doc');
    await user.click(screen.getByRole('button', { name: 'Start job' }));

    await waitFor(() => {
      expect(spies.jobsCreate).toHaveBeenCalledTimes(1);
    });
    expect(spies.jobsCreate.mock.calls[0]?.[0]).toEqual({
      prompt: 'Summarize the architecture doc',
    });
    expect(onJobCreated).toHaveBeenCalledWith('run-created-42');
  });
});
