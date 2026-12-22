import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentEvent } from '@aio/contract';
import { createControlledEventStream, createMockApiClient } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { JobDetailPage } from './JobDetailPage';

function makeEvent<T extends AgentEvent>(event: T): T {
  return event;
}

function renderJobDetail(runId: string, client: ReturnType<typeof createMockApiClient>['client']) {
  return renderWithProviders(<JobDetailPage runId={runId} reconnectDelayMs={10} />, { client });
}

describe('JobDetailPage', () => {
  it('renders an ordered event timeline and shows the final message when completed', async () => {
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-100', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-100',
          seq: 2,
          traceId: 'trace-1',
          ts: '2026-11-29T10:00:02Z',
          type: 'step',
          node: 'planner',
          detail: 'Drafting plan',
        }),
      );
      stream.push(
        makeEvent({
          runId: 'run-100',
          seq: 0,
          traceId: 'trace-1',
          ts: '2026-11-29T10:00:00Z',
          type: 'queued',
        }),
      );
      stream.push(
        makeEvent({
          runId: 'run-100',
          seq: 1,
          traceId: 'trace-1',
          ts: '2026-11-29T10:00:01Z',
          type: 'running',
          workerId: 'worker-1',
        }),
      );
      stream.push(
        makeEvent({
          runId: 'run-100',
          seq: 3,
          traceId: 'trace-1',
          ts: '2026-11-29T10:00:03Z',
          type: 'completed',
          output: 'All tasks finished cleanly.',
        }),
      );
      stream.finish();
    });

    const timeline = await screen.findByRole('list', { name: 'Event timeline' });
    await waitFor(() => {
      expect(within(timeline).getAllByRole('listitem')).toHaveLength(4);
    });

    const items = within(timeline).getAllByRole('listitem');
    expect(items.map((el) => el.getAttribute('data-seq'))).toEqual(['0', '1', '2', '3']);

    const finalSection = screen.getByRole('region', { name: 'Final message' });
    expect(within(finalSection).getByText('All tasks finished cleanly.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('resumes from the last seq on reconnect without duplicating events', async () => {
    const firstStream = createControlledEventStream();
    const secondStream = createControlledEventStream();
    let callCount = 0;

    const { client, spies } = createMockApiClient({
      jobsEvents: async () => {
        callCount += 1;
        return callCount === 1 ? firstStream.iterable : secondStream.iterable;
      },
    });

    renderJobDetail('run-reconnect', client);

    act(() => {
      firstStream.push(
        makeEvent({
          runId: 'run-reconnect',
          seq: 0,
          traceId: 'trace-r',
          ts: '2026-11-29T10:00:00Z',
          type: 'queued',
        }),
      );
      firstStream.push(
        makeEvent({
          runId: 'run-reconnect',
          seq: 1,
          traceId: 'trace-r',
          ts: '2026-11-29T10:00:01Z',
          type: 'running',
        }),
      );
      firstStream.fail(new Error('network drop'));
    });

    await waitFor(() => {
      expect(spies.jobsEvents).toHaveBeenCalledTimes(2);
    });

    expect(spies.jobsEvents.mock.calls[0]?.[0]).toEqual({ runId: 'run-reconnect' });
    expect(spies.jobsEvents.mock.calls[1]?.[0]).toEqual({
      runId: 'run-reconnect',
      afterSeq: 1,
    });

    act(() => {
      secondStream.push(
        makeEvent({
          runId: 'run-reconnect',
          seq: 2,
          traceId: 'trace-r',
          ts: '2026-11-29T10:00:02Z',
          type: 'completed',
          output: 'Recovered after reconnect',
        }),
      );
      secondStream.finish();
    });

    const timeline = await screen.findByRole('list', { name: 'Event timeline' });
    await waitFor(() => {
      expect(within(timeline).getAllByRole('listitem')).toHaveLength(3);
    });
    const finalSection = screen.getByRole('region', { name: 'Final message' });
    expect(within(finalSection).getByText('Recovered after reconnect')).toBeInTheDocument();
  });

  it('shows Approve and Reject buttons only when latest event is awaiting_approval and submits decisions', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    const { client, spies } = createMockApiClient({
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-approval', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-approval',
          seq: 0,
          traceId: 'trace-a',
          ts: '2026-11-29T10:00:00Z',
          type: 'running',
        }),
      );
    });

    await screen.findAllByRole('listitem');
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-approval',
          seq: 1,
          traceId: 'trace-a',
          ts: '2026-11-29T10:00:01Z',
          type: 'awaiting_approval',
          prompt: 'Approve deploying the draft summary?',
          interruptId: 'int-1',
        }),
      );
    });

    const approvalRegion = await screen.findByRole('region', { name: 'Approval required' });
    expect(
      within(approvalRegion).getByText('Approve deploying the draft summary?'),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Note (optional)'), 'Looks good');
    await user.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(spies.jobsApprove).toHaveBeenCalledTimes(1);
    });
    expect(spies.jobsApprove.mock.calls[0]?.[0]).toEqual({
      runId: 'run-approval',
      approved: true,
      note: 'Looks good',
    });

    await user.click(screen.getByRole('button', { name: 'Reject' }));

    await waitFor(() => {
      expect(spies.jobsApprove).toHaveBeenCalledTimes(2);
    });
    expect(spies.jobsApprove.mock.calls[1]?.[0]).toEqual({
      runId: 'run-approval',
      approved: false,
    });

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-approval',
          seq: 2,
          traceId: 'trace-a',
          ts: '2026-11-29T10:00:02Z',
          type: 'resumed',
          approved: true,
          note: 'Looks good',
        }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    });
  });

  it('shows Cancel button while running and invokes jobs.cancel', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    const { client, spies } = createMockApiClient({
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-cancel', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-cancel',
          seq: 0,
          traceId: 'trace-c',
          ts: '2026-11-29T10:00:00Z',
          type: 'running',
        }),
      );
    });

    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' });
    await user.click(cancelBtn);

    await waitFor(() => {
      expect(spies.jobsCancel).toHaveBeenCalledTimes(1);
    });
    expect(spies.jobsCancel.mock.calls[0]?.[0]).toEqual({ runId: 'run-cancel' });
  });

  it('[REQ-playbook-018.S4] links a playbook-move run to its move and hides Approve, Reject, and Cancel', async () => {
    const stream = createControlledEventStream();
    const { client, spies } = createMockApiClient({
      jobsGet: async (input) => ({
        runId: input.runId,
        kind: 'playbook-move',
        moveId: 'move_1',
        status: 'awaiting_approval',
        prompt: 'playbook-move:number-lands:v1',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      }),
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-move-approval', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-move-approval',
          seq: 0,
          traceId: 'trace-move',
          ts: '2026-11-29T10:00:00Z',
          type: 'awaiting_approval',
          prompt: 'Approve the move build?',
          interruptId: 'int-move',
        }),
      );
    });

    // The move owns the decision, so the job page only links to it.
    const openMove = await screen.findByRole('link', { name: 'Open move' });
    expect(openMove).toHaveAttribute('href', '/playbook/move_1');
    expect(screen.queryByRole('region', { name: 'Approval required' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(spies.jobsApprove).not.toHaveBeenCalled();
  });

  it('[REQ-playbook-018.S4] offers no Cancel for a running playbook-move run and keeps the move link', async () => {
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsGet: async (input) => ({
        runId: input.runId,
        kind: 'playbook-move',
        moveId: 'move_2',
        status: 'running',
        prompt: 'playbook-move:mechanism-flow:v2',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      }),
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-move-running', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-move-running',
          seq: 0,
          traceId: 'trace-move',
          ts: '2026-11-29T10:00:00Z',
          type: 'running',
        }),
      );
    });

    const openMove = await screen.findByRole('link', { name: 'Open move' });
    expect(openMove).toHaveAttribute('href', '/playbook/move_2');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('[REQ-playbook-018.S4] shows neither the move link nor the decision controls when the playbook move is gone', async () => {
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsGet: async (input) => ({
        runId: input.runId,
        kind: 'playbook-move',
        moveId: null,
        status: 'awaiting_approval',
        prompt: 'playbook-move:deleted-move:v1',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      }),
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-move-deleted', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-move-deleted',
          seq: 0,
          traceId: 'trace-move',
          ts: '2026-11-29T10:00:00Z',
          type: 'awaiting_approval',
          prompt: 'Approve the move build?',
          interruptId: 'int-gone',
        }),
      );
    });

    await screen.findAllByRole('listitem');
    expect(screen.queryByRole('link', { name: 'Open move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('[P4-R7] links an episode run to its episode and hides Approve, Reject, and Cancel', async () => {
    const stream = createControlledEventStream();
    const { client, spies } = createMockApiClient({
      jobsGet: async (input) => ({
        runId: input.runId,
        kind: 'episode',
        episodeId: 'ep_1',
        status: 'awaiting_approval',
        prompt: 'episode:ep_1:investigation',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      }),
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-episode-approval', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-episode-approval',
          seq: 0,
          traceId: 'trace-ep',
          ts: '2026-11-29T10:00:00Z',
          type: 'awaiting_approval',
          prompt: 'Approve the episode step?',
          interruptId: 'int-ep',
        }),
      );
    });

    // The episode page owns the decision, so the job page only links to it.
    const openEpisode = await screen.findByRole('link', { name: 'Open episode' });
    expect(openEpisode).toHaveAttribute('href', '/episodes/ep_1');
    expect(screen.queryByRole('region', { name: 'Approval required' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(spies.jobsApprove).not.toHaveBeenCalled();
  });

  it('[P4-R7] offers no Cancel for a running episode run and keeps the episode link', async () => {
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsGet: async (input) => ({
        runId: input.runId,
        kind: 'episode',
        episodeId: 'ep_2',
        status: 'running',
        prompt: 'episode:ep_2:script',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      }),
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-episode-running', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-episode-running',
          seq: 0,
          traceId: 'trace-ep',
          ts: '2026-11-29T10:00:00Z',
          type: 'running',
        }),
      );
    });

    const openEpisode = await screen.findByRole('link', { name: 'Open episode' });
    expect(openEpisode).toHaveAttribute('href', '/episodes/ep_2');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('[P4-R7] shows neither the episode link nor the decision controls when the episode is gone', async () => {
    const stream = createControlledEventStream();
    const { client } = createMockApiClient({
      jobsGet: async (input) => ({
        runId: input.runId,
        kind: 'episode',
        episodeId: null,
        status: 'awaiting_approval',
        prompt: 'episode:deleted-ep:investigation',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      }),
      jobsEvents: async () => stream.iterable,
    });

    renderJobDetail('run-episode-deleted', client);

    act(() => {
      stream.push(
        makeEvent({
          runId: 'run-episode-deleted',
          seq: 0,
          traceId: 'trace-ep',
          ts: '2026-11-29T10:00:00Z',
          type: 'awaiting_approval',
          prompt: 'Approve the episode step?',
          interruptId: 'int-ep-gone',
        }),
      );
    });

    await screen.findAllByRole('listitem');
    expect(screen.queryByRole('link', { name: 'Open episode' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });
});
