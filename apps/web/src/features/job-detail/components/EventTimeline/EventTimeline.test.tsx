import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { AgentEvent } from '@aio/contract';
import { renderWithProviders } from '../../../../test/render';
import { EventTimeline } from './EventTimeline';

const base = (seq: number) => ({
  runId: '5b1f0c1e-1111-4222-8333-444455556666',
  seq,
  traceId: 'trace_1',
  ts: '2026-12-22T09:00:00.000Z',
});

describe('EventTimeline', () => {
  it('names every event in plain words and joins a streamed reply into one entry', () => {
    const events: AgentEvent[] = [
      { ...base(0), type: 'queued' },
      { ...base(1), type: 'step', node: 'series.plan.draft_outline' },
      { ...base(2), type: 'message.delta', delta: 'Hello ' },
      { ...base(3), type: 'message.delta', delta: 'world' },
      { ...base(4), type: 'completed', output: 'Done' },
    ];
    renderWithProviders(<EventTimeline events={events} />);
    const rows = within(screen.getByRole('list', { name: 'Event timeline' })).getAllByRole(
      'listitem',
    );
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent(/^Queued/);
    expect(rows[1]).toHaveTextContent(/^Draft outline/);
    expect(rows[2]).toHaveTextContent(/^Reply.*Hello world$/);
    expect(rows[3]).toHaveTextContent(/^Completed.*Done$/);
    // No raw sequence number, event type or graph path reaches the owner (`RULE-human-titles`).
    expect(screen.queryByText(/#\d|message\.delta|series\.plan/)).not.toBeInTheDocument();
  });
});
