import { describe, expect, it } from 'vitest';
import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import {
  AgentEventSchema,
  ApproveJobInputSchema,
  CreateJobInputSchema,
  JobSchema,
  contract,
} from './index.js';

describe('@aio/contract', () => {
  it('validates job schemas', () => {
    expect(CreateJobInputSchema.parse({ prompt: 'hello' })).toEqual({ prompt: 'hello' });
    expect(ApproveJobInputSchema.parse({ runId: 'run-1', approved: true, note: 'lgtm' })).toEqual({
      runId: 'run-1',
      approved: true,
      note: 'lgtm',
    });
    expect(
      JobSchema.parse({
        runId: 'run-1',
        status: 'queued',
        createdAt: '2026-11-29T00:00:00.000Z',
        updatedAt: '2026-11-29T00:00:00.000Z',
      }).status,
    ).toBe('queued');
  });

  it('validates discriminated AgentEvent union', () => {
    const evt = AgentEventSchema.parse({
      type: 'awaiting_approval',
      runId: 'run-1',
      seq: 3,
      traceId: 'trace-1',
      ts: '2026-11-29T00:00:00.000Z',
      prompt: 'Approve deployment?',
    });
    expect(evt.type).toBe('awaiting_approval');
  });

  it('generates OpenAPI specification for all procedures', async () => {
    const generator = new OpenAPIGenerator({
      schemaConverters: [new ZodToJsonSchemaConverter()],
    });
    const spec = await generator.generate(contract, {
      info: { title: 'Test API', version: '0.0.1' },
    });
    expect(spec.paths).toBeDefined();
    expect(Object.keys(spec.paths ?? {})).toEqual(
      expect.arrayContaining([
        '/health',
        '/jobs',
        '/jobs/{runId}',
        '/jobs/{runId}/events',
        '/jobs/{runId}/approve',
        '/jobs/{runId}/cancel',
      ]),
    );
  });
});
