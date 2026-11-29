import { describe, expect, it } from 'vitest';
import {
  AGENT_JOBS_QUEUE,
  AgentEventSchema,
  RunControlMessageSchema,
  runControlChannel,
  runEventsChannel,
  type AgentEvent,
} from './index.js';

describe('@aio/agent-events', () => {
  it('exports queue and channel naming constants', () => {
    expect(AGENT_JOBS_QUEUE).toBe('agent-jobs');
    expect(runEventsChannel('abc-123')).toBe('run:abc-123:events');
    expect(runControlChannel('abc-123')).toBe('run:abc-123:control');
  });

  it('parses all 11 AgentEvent variants', () => {
    const base = {
      runId: 'run-1',
      seq: 1,
      traceId: 'trace-1',
      ts: '2026-11-29T00:00:00.000Z',
    };

    const samples: AgentEvent[] = [
      { ...base, type: 'queued' },
      { ...base, type: 'running', workerId: 'worker-1' },
      { ...base, type: 'step', node: 'plan' },
      { ...base, type: 'tool.call', callId: 'c1', toolName: 'search' },
      { ...base, type: 'tool.result', callId: 'c1', toolName: 'search', ok: true },
      { ...base, type: 'message.delta', delta: 'hello' },
      { ...base, type: 'awaiting_approval', prompt: 'proceed?' },
      { ...base, type: 'resumed', approved: true },
      { ...base, type: 'completed', output: 'done' },
      { ...base, type: 'failed', error: 'boom' },
      { ...base, type: 'cancelled', reason: 'user' },
    ];

    for (const sample of samples) {
      expect(AgentEventSchema.parse(sample)).toEqual(sample);
    }
  });

  it('parses control messages', () => {
    expect(
      RunControlMessageSchema.parse({
        action: 'cancel',
        runId: 'run-1',
        reason: 'user requested',
      }),
    ).toMatchObject({ action: 'cancel', runId: 'run-1' });
  });
});
