import { describe, expect, it } from 'vitest';
import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import {
  AgentEventSchema,
  ApproveJobInputSchema,
  ChannelDetailSchema,
  ChannelSummarySchema,
  CreateChannelInputSchema,
  CreateJobInputSchema,
  FieldDefinitionInputSchema,
  JobSchema,
  LeanDescriptionSchema,
  ListPresetsOutputSchema,
  OUTPUT_KIND_IDS,
  STEP_IDS,
  SetFieldDefinitionsInputSchema,
  SetFieldValuesInputSchema,
  SetStepReviewInputSchema,
  UpdateChannelInputSchema,
  UpdateOutputPlanInputSchema,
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

  it('[REQ-channel-001] validates CreateChannelInputSchema for finance and custom niches', () => {
    expect(
      CreateChannelInputSchema.parse({
        name: '  Anon Analyst  ',
        niche: 'finance',
        description: 'Plain-English breakdowns of public filings.',
      }),
    ).toEqual({
      name: 'Anon Analyst',
      niche: 'finance',
      description: 'Plain-English breakdowns of public filings.',
    });

    expect(CreateChannelInputSchema.parse({ name: 'Lab Channel', niche: 'custom' })).toEqual({
      name: 'Lab Channel',
      niche: 'custom',
    });

    expect(() => CreateChannelInputSchema.parse({ name: 'Bad', niche: 'gaming' })).toThrow();

    // A blank name is not a schema error: the service rejects it with the spec's message
    // ("Channel name is required", REQ-channel-001 N1) so the HTTP body carries that message.
    expect(CreateChannelInputSchema.parse({ name: '   ', niche: 'finance' })).toEqual({
      name: '',
      niche: 'finance',
    });
  });

  it('[REQ-channel-002] enforces lean channel description (<= 3 sentences and <= 500 chars)', () => {
    expect(LeanDescriptionSchema.parse('')).toBe('');
    expect(LeanDescriptionSchema.parse('One. Two! Three?')).toBe('One. Two! Three?');

    const fourSentences = LeanDescriptionSchema.safeParse('One. Two. Three. Four.');
    expect(fourSentences.success).toBe(false);
    if (!fourSentences.success) {
      expect(fourSentences.error.issues[0]?.message).toContain('3 sentences');
    }

    const tooLong = LeanDescriptionSchema.safeParse('a'.repeat(501));
    expect(tooLong.success).toBe(false);

    expect(
      UpdateChannelInputSchema.safeParse({
        channelId: 'ch_1',
        description: 'One. Two. Three. Four.',
      }).success,
    ).toBe(false);
  });

  it('[REQ-channel-004] defines the 5 ordered episode steps and 14 built-in output kinds', () => {
    expect(STEP_IDS).toEqual(['topic', 'investigation', 'script', 'material', 'assembly']);
    expect(OUTPUT_KIND_IDS).toEqual([
      'series-plan',
      'fact-sheet',
      'clippings',
      'script',
      'voice-over',
      'shot-list',
      'moves',
      'cut-renders',
      'video',
      'package',
      'thumbnail',
      'shorts',
      'document',
      'fields',
    ]);

    const parsed = ListPresetsOutputSchema.parse({
      presets: [
        { id: 'finance', label: 'Finance', description: 'Finance preset', outputCount: 14 },
        { id: 'custom', label: 'Custom', description: 'Start empty', outputCount: 0 },
      ],
      steps: [
        { id: 'topic', order: 1, label: 'Topic' },
        { id: 'investigation', order: 2, label: 'Investigation' },
        { id: 'script', order: 3, label: 'Script' },
        { id: 'material', order: 4, label: 'Material' },
        { id: 'assembly', order: 5, label: 'Assembly' },
      ],
      outputKinds: [
        {
          id: 'series-plan',
          label: 'Series plan',
          step: 'topic',
          parts: false,
          needs: [],
          max: 1,
          defaultChecklist: [],
          defaultPartChecklist: [],
        },
      ],
    });
    expect(parsed.presets).toHaveLength(2);
    expect(parsed.steps).toHaveLength(5);
  });

  it('[REQ-channel-006] validates output plan update payloads and review map updates', () => {
    const planInput = UpdateOutputPlanInputSchema.parse({
      channelId: 'ch_1',
      salvage: 'manual',
      basePlan: { types: [], salvage: 'ai' },
      types: [
        {
          name: 'Sponsor Read',
          kind: 'document',
          step: 'script',
          approver: 'owner',
        },
      ],
    });
    expect(planInput.types[0]?.brief).toBe('');
    expect(planInput.types[0]?.checklist).toEqual([]);

    expect(
      SetStepReviewInputSchema.parse({
        channelId: 'ch_1',
        step: 'script',
        mode: 'auto',
      }),
    ).toEqual({
      channelId: 'ch_1',
      step: 'script',
      mode: 'auto',
    });
  });

  it('[REQ-channel-009] validates custom field definition and value patch schemas', () => {
    const defInput = FieldDefinitionInputSchema.parse({
      label: 'Target Audience',
      kind: 'text',
      filledBy: 'owner',
    });
    expect(defInput.instruction).toBe('');
    expect(defInput.givenTo).toEqual([]);

    expect(
      SetFieldDefinitionsInputSchema.parse({
        channelId: 'ch_1',
        level: 'episode',
        definitions: [defInput],
        baseDefinitions: [],
      }).level,
    ).toBe('episode');

    expect(
      SetFieldValuesInputSchema.parse({
        channelId: 'ch_1',
        level: 'episode',
        entityId: 'ep_1',
        values: {
          'key-tickers': ['NVDA', 'MSFT'],
          'old-key': null,
        },
      }).values['old-key'],
    ).toBeNull();
  });

  it('[REQ-channel-013] validates channel summary and detail schemas with minimal activity', () => {
    const summary = ChannelSummarySchema.parse({
      id: 'ch_1',
      name: 'Anon Analyst',
      niche: 'finance',
      description: 'Plain-English filings.',
      language: 'English',
      outputCount: 14,
      planValid: true,
      planRefusal: null,
      ownerGateCount: 5,
      fullVibe: false,
      fieldCount: 2,
      activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(summary.activity.producing).toBe(false);

    const detail = ChannelDetailSchema.parse({
      id: 'ch_1',
      name: 'Anon Analyst',
      niche: 'finance',
      description: 'Plain-English filings.',
      language: 'English',
      outputPlan: { types: [], salvage: 'ai' },
      planValidation: { valid: false, refusal: 'No outputs', problems: [] },
      reviewMap: {
        steps: STEP_IDS.map((step) => ({
          step,
          mode: 'auto' as const,
          outputCount: 0,
          ownerApprovedCount: 0,
        })),
        fullVibe: true,
      },
      fieldDefinitions: [],
      channelFieldValues: {},
      activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(detail.reviewMap.fullVibe).toBe(true);
  });

  it('[REQ-channel-031.S1] PresetSummarySchema includes custom-field presets in fields', () => {
    const sampleField = {
      key: 'target-audience',
      label: 'Target Audience',
      level: 'channel',
      kind: 'text',
      filledBy: 'owner',
      instruction: '',
      givenTo: [],
      removed: false,
    };
    const parsed = ListPresetsOutputSchema.parse({
      presets: [
        {
          id: 'finance',
          label: 'Finance',
          description: 'Finance preset',
          outputCount: 14,
          fields: [sampleField],
        },
      ],
      steps: [{ id: 'topic', order: 1, label: 'Topic' }],
      outputKinds: [],
    });
    const preset = parsed.presets[0] as Record<string, unknown>;
    expect(preset.fields).toEqual([expect.objectContaining({ label: 'Target Audience', level: 'channel', filledBy: 'owner' })]);
  });

  it('[REQ-channel-001] generates OpenAPI specification for all job and channel procedures', async () => {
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
        '/channels',
        '/channels/presets',
        '/channels/{channelId}',
        '/channels/{channelId}/output-plan',
        '/channels/{channelId}/review-map/{step}',
        '/channels/{channelId}/fields/{level}',
        '/channels/{channelId}/field-values/{level}/{entityId}',
      ]),
    );
  });
});
