import { SERIES_PLAN_START_JOB, type AgentEvent } from '@aio/agent-events';
import {
  FakeSeriesPlannerModel,
  MemorySaver,
  SERIES_PLAN_DEFAULT_CHECKLIST,
} from '@aio/domain-agent';
import {
  trace,
  type Attributes,
  type Span,
  type SpanOptions,
  type Tracer,
  type TracerProvider,
} from '@opentelemetry/api';
import { describe, expect, it } from 'vitest';
import { executeSeriesPlanJob } from './series-plan-handler.js';
import type { SeriesPlanStorePort } from './series-plan-store.js';

/** Records every span the handler starts, with all attributes ever set on it. */
function recordingProvider() {
  const spans: Array<{ name: string; attributes: Attributes; events: string[] }> = [];
  const tracer = {
    startSpan(name: string, options?: SpanOptions): Span {
      const rec = { name, attributes: { ...(options?.attributes ?? {}) }, events: [] as string[] };
      spans.push(rec);
      const span: Span = {
        spanContext: () => ({ traceId: '0'.repeat(32), spanId: '0'.repeat(16), traceFlags: 1 }),
        setAttribute: (k, v) => ((rec.attributes[k] = v), span),
        setAttributes: (a) => (Object.assign(rec.attributes, a), span),
        addEvent: (n, a) => (rec.events.push(n, JSON.stringify(a ?? {})), span),
        addLink: () => span,
        addLinks: () => span,
        setStatus: (s) => (rec.events.push(String(s.message ?? '')), span),
        updateName: (n) => ((rec.name = n), span),
        end: () => {},
        isRecording: () => true,
        recordException: (e) => (rec.events.push(String(e)), span),
      };
      return span;
    },
    startActiveSpan(name: string, ...rest: unknown[]) {
      const fn = rest[rest.length - 1] as (span: Span) => unknown;
      const options = (rest.length > 1 ? rest[0] : undefined) as SpanOptions | undefined;
      return fn(this.startSpan(name, options));
    },
  } as Tracer;
  const provider: TracerProvider = { getTracer: () => tracer };
  return { provider, spans };
}

describe('worker series-plan spans', () => {
  it('[REQ-series-010.S2] spans carry ids only, never prompts or plan content', async () => {
    const { provider, spans } = recordingProvider();
    expect(trace.setGlobalTracerProvider(provider)).toBe(true);
    try {
      const markers = ['zebraquartz', 'mangotelescope', 'violetharbor', 'copperlantern'];
      const emitted: string[] = [];
      let seq = 1;
      const store: SeriesPlanStorePort = {
        saveDraft: async (_id, plan) => void emitted.push(JSON.stringify(plan)),
        markProposed: async (input) => void emitted.push(JSON.stringify(input.plan)),
        approveAndMaterializeEpisodes: async () => {},
        markFailed: async () => {},
        clearFailure: async () => {},
      };

      await executeSeriesPlanJob(
        {
          kind: SERIES_PLAN_START_JOB,
          runId: 'run_span',
          seriesId: 'ser_span',
          channelId: 'ch_1',
          title: `Title ${markers[0]}`,
          topic: `Topic ${markers[1]}`,
          episodeCount: 3,
          channelBrief: `Channel brief ${markers[3]}`,
          customFields: { audience: markers[2]! },
          planBrief: `Brief ${markers[0]} ${markers[1]}`,
          checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
          approver: 'owner',
          mode: 'rework',
          ownerNotes: `Notes ${markers[2]}`,
          lockedEpisodes: [],
          maxRounds: 3,
          traceId: 'trace_span',
        },
        {
          checkpointer: new MemorySaver(),
          eventEmitter: {
            emit: async (e) => ({ ...e, seq: seq++, ts: '2026-11-30T00:00:00.000Z' }) as AgentEvent,
          },
          seriesStore: store,
          modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
          workerId: 'w1',
        },
      );

      const taskSpans = spans.filter((s) => s.name.startsWith('series_plan.task.'));
      expect(taskSpans.length).toBeGreaterThan(0);
      for (const s of taskSpans) {
        expect(s.attributes).toMatchObject({
          'aio.run_id': 'run_span',
          'aio.series_id': 'ser_span',
          'aio.task_name': expect.any(String),
          'aio.round': expect.any(Number),
        });
      }
      const recorded = JSON.stringify(spans);
      for (const marker of markers) expect(recorded).not.toContain(marker);
      const premise = (JSON.parse(emitted.at(-1)!) as { premise: string }).premise;
      expect(recorded).not.toContain(premise);
    } finally {
      trace.disable();
    }
  });
});
