import { describe, expect, it } from 'vitest';
import {
  AGENT_JOBS_QUEUE,
  AgentEventSchema,
  ResumeJobDataSchema,
  RunControlMessageSchema,
  StartJobDataSchema,
  extractEventPayload,
  parseRedisConnection,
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

  it('parses start and resume job payloads', () => {
    expect(StartJobDataSchema.parse({ runId: 'r1', prompt: 'Summarize' })).toEqual({
      runId: 'r1',
      prompt: 'Summarize',
    });

    expect(
      StartJobDataSchema.parse({
        kind: 'start',
        runId: 'r1',
        prompt: 'Summarize',
        traceId: 't1',
        traceparent: 'tp',
      }),
    ).toEqual({
      kind: 'start',
      runId: 'r1',
      prompt: 'Summarize',
      traceId: 't1',
      traceparent: 'tp',
    });

    expect(ResumeJobDataSchema.parse({ runId: 'r1', approved: true, note: 'ok' })).toEqual({
      runId: 'r1',
      approved: true,
      note: 'ok',
    });
  });

  it('rejects a start payload with an empty prompt and a resume without approved', () => {
    expect(() => StartJobDataSchema.parse({ runId: 'r1', prompt: '' })).toThrow();
    expect(() => ResumeJobDataSchema.parse({ runId: 'r1' })).toThrow();
  });

  it('extracts the variant-only payload from an AgentEvent', () => {
    expect(
      extractEventPayload({
        runId: 'r1',
        seq: 3,
        type: 'running',
        traceId: 't1',
        ts: '2026-11-29T00:00:03.000Z',
        workerId: 'worker-1',
      }),
    ).toEqual({ workerId: 'worker-1' });

    expect(
      extractEventPayload({
        runId: 'r1',
        seq: 1,
        type: 'queued',
        traceId: 't1',
        ts: '2026-11-29T00:00:00.000Z',
      }),
    ).toEqual({});
  });

  it('parses a Redis URL into BullMQ connection options', () => {
    expect(parseRedisConnection('redis://:secret@127.0.0.1:16379/4')).toEqual({
      host: '127.0.0.1',
      port: 16379,
      password: 'secret',
      db: 4,
      maxRetriesPerRequest: null,
    });

    expect(parseRedisConnection('redis://localhost')).toEqual({
      host: 'localhost',
      port: 6379,
      maxRetriesPerRequest: null,
    });
  });
});
