import { z } from 'zod';
import { ReviewRoundSchema } from './series-schemas.js';

export const EVIDENCE_TYPES = [
  'source-proof',
  'mechanism',
  'magnitude',
  'consequence',
  'context',
] as const;
export const EvidenceTypeSchema = z.enum(EVIDENCE_TYPES);

export const MOVE_CARRIES = ['graphic', 'text'] as const;
export const MoveCarriesSchema = z.enum(MOVE_CARRIES);

export const MOVE_FAMILIES = ['document', 'illustration'] as const;
export const MoveFamilySchema = z.enum(MOVE_FAMILIES);

export const MATERIAL_KINDS = ['filing-excerpt', 'figure', 'series', 'headline', 'phrase'] as const;
export const MaterialKindSchema = z.enum(MATERIAL_KINDS);

export const BEAT_ANCHOR_KINDS = ['subject-word', 'number-spoken', 'clause-start', 'none'] as const;
export const BeatAnchorKindSchema = z.enum(BEAT_ANCHOR_KINDS);

export const TIMING_TOKENS = ['fast', 'moderate', 'slow'] as const;
export const TimingTokenSchema = z.enum(TIMING_TOKENS);

export const MOVE_VERSION_STATUSES = ['proposed', 'approved', 'rejected'] as const;
export const MoveVersionStatusSchema = z.enum(MOVE_VERSION_STATUSES);

export const MOVE_BUILD_STATUSES = ['idle', 'building', 'ready', 'failed'] as const;
export const MoveBuildStatusSchema = z.enum(MOVE_BUILD_STATUSES);

export const PLAYBOOK_MOVE_TASK_NAMES = [
  'playbook.move.draft',
  'playbook.move.measure',
  'playbook.move.review',
  'playbook.move.revise',
  'playbook.move.finalize',
] as const;
export const PlaybookMoveTaskNameSchema = z.enum(PLAYBOOK_MOVE_TASK_NAMES);

export const PLAYBOOK_DEFAULTS = {
  fps: 30,
  timing: {
    fast: 0.3,
    moderate: 0.6,
    slow: 1.2,
  },
  maxRounds: 3,
} as const;

export const MOVE_KEY_REGEX = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const MOVE_KEY_MAX_CHARS = 80;
export const MOVE_NAME_MAX_CHARS = 120;
export const MOVE_INTENT_MAX_CHARS = 500;
export const MOVE_GUIDANCE_MAX_CHARS = 500;
export const MOVE_NOTES_MAX_CHARS = 2000;

export const MoveKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(MOVE_KEY_MAX_CHARS)
  .regex(MOVE_KEY_REGEX, 'Move key must be kebab-case starting with a letter');

export const MoveNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MOVE_NAME_MAX_CHARS)
  .refine((value) => !/\d/.test(value), {
    message: 'Move name must be general and contain no digits',
  });

export const MoveSlotSchema = z.object({
  name: z.string().trim().min(1).max(60),
  material: MaterialKindSchema,
  maxChars: z.number().int().positive().nullable(),
  required: z.boolean(),
});

export const MoveBeatSchema = z.object({
  name: z.string().trim().min(1).max(60),
  anchor: BeatAnchorKindSchema,
  timing: TimingTokenSchema,
  holdSec: z.number().positive().max(30),
});

export const MoveSlotFillSchema = z.object({
  slot: z.string().trim().min(1).max(60),
  kind: MaterialKindSchema,
  text: z.string(),
  refs: z.array(z.string()).default([]),
});

export const BeatAnchorSchema = z.object({
  beat: z.string().trim().min(1).max(60),
  wordIndex: z.number().int().nonnegative(),
});

export const MoveSampleSchema = z.object({
  narrationText: z.string().trim().min(1),
  variant: z.string().trim().min(1),
  fills: z.array(MoveSlotFillSchema),
  anchors: z.array(BeatAnchorSchema),
});

export const MoveReviewRunSchema = z.object({
  passed: z.boolean(),
  rounds: z.array(ReviewRoundSchema),
});

export const MoveSpecSchema = z.object({
  intent: z.string().trim().min(1).max(MOVE_INTENT_MAX_CHARS),
  evidenceTypes: z.array(EvidenceTypeSchema).min(1),
  useWhen: z.string().trim().max(MOVE_GUIDANCE_MAX_CHARS).default(''),
  avoidWhen: z.string().trim().max(MOVE_GUIDANCE_MAX_CHARS).default(''),
  carries: MoveCarriesSchema.default('graphic'),
  family: MoveFamilySchema.default('document'),
  slots: z.array(MoveSlotSchema),
  variants: z.array(z.string().trim().min(1).max(60)).min(1),
  beats: z.array(MoveBeatSchema).min(1),
});

export const MoveVersionSummarySchema = z.object({
  id: z.string().min(1),
  moveId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  status: MoveVersionStatusSchema,
  buildStatus: MoveBuildStatusSchema,
  intent: z.string().min(1),
  evidenceTypes: z.array(EvidenceTypeSchema).min(1),
  carries: MoveCarriesSchema,
  family: MoveFamilySchema,
  activeRunId: z.string().min(1).nullable(),
  failedTask: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const MoveVersionDetailSchema = z.object({
  id: z.string().min(1),
  moveId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  status: MoveVersionStatusSchema,
  buildStatus: MoveBuildStatusSchema,
  intent: z.string().min(1),
  evidenceTypes: z.array(EvidenceTypeSchema).min(1),
  useWhen: z.string(),
  avoidWhen: z.string(),
  carries: MoveCarriesSchema,
  family: MoveFamilySchema,
  slots: z.array(MoveSlotSchema),
  variants: z.array(z.string().min(1)).min(1),
  beats: z.array(MoveBeatSchema).min(1),
  sample: MoveSampleSchema.nullable(),
  reviewRun: MoveReviewRunSchema.nullable(),
  notes: z.string().nullable(),
  activeRunId: z.string().min(1).nullable(),
  retryCount: z.number().int().nonnegative(),
  failedTask: z.string().nullable(),
  failedError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const MoveCardSchema = z.object({
  moveId: z.string().min(1),
  versionId: z.string().min(1),
  key: MoveKeySchema,
  name: z.string().min(1),
  versionNumber: z.number().int().positive(),
  status: MoveVersionStatusSchema,
  buildStatus: MoveBuildStatusSchema,
  intent: z.string().min(1),
  evidenceTypes: z.array(EvidenceTypeSchema).min(1),
  useWhen: z.string(),
  avoidWhen: z.string(),
  carries: MoveCarriesSchema,
  family: MoveFamilySchema,
  slots: z.array(MoveSlotSchema),
  variants: z.array(z.string().min(1)).min(1),
  beats: z.array(MoveBeatSchema).min(1),
  failedTask: z.string().nullable(),
});

export const MoveDetailSchema = z.object({
  id: z.string().min(1),
  key: MoveKeySchema,
  name: z.string().min(1),
  activeVersionId: z.string().min(1).nullable(),
  versions: z.array(MoveVersionDetailSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const SceneNeedInputSchema = z.object({
  intent: z.string().trim().min(1).max(MOVE_INTENT_MAX_CHARS),
  feel: z.string().trim().min(1).max(120),
  evidence: EvidenceTypeSchema,
  materialKinds: z.array(MaterialKindSchema).min(1),
  anchors: z.array(z.number().int().nonnegative()).optional(),
  cutRef: z.string().trim().min(1).max(120).optional(),
});

export const ResolveSceneNeedPulledSchema = z.object({
  outcome: z.literal('pulled'),
  matchedMove: MoveCardSchema,
  matchedVersionId: z.string().min(1),
  suggestedVariant: z.string().min(1),
  candidates: z.array(MoveCardSchema),
});

export const ResolveSceneNeedCreatedSchema = z.object({
  outcome: z.literal('created'),
  runId: z.string().min(1),
  move: MoveDetailSchema,
  version: MoveVersionDetailSchema,
});

export const ResolveSceneNeedOutputSchema = z.discriminatedUnion('outcome', [
  ResolveSceneNeedPulledSchema,
  ResolveSceneNeedCreatedSchema,
]);

export const MoveUseSchema = z.object({
  id: z.string().min(1),
  moveVersionId: z.string().min(1),
  cutRef: z.string().min(1),
  episodeId: z.string().min(1).nullable(),
  variant: z.string().min(1),
  fills: z.array(MoveSlotFillSchema),
  anchors: z.array(BeatAnchorSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ListMovesOutputSchema = z.array(MoveCardSchema);

export const CreateMoveInputSchema = z
  .object({
    key: MoveKeySchema,
    name: MoveNameSchema,
    intent: z.string().trim().min(1).max(MOVE_INTENT_MAX_CHARS),
    evidenceTypes: z.array(EvidenceTypeSchema).min(1),
    useWhen: z.string().trim().max(MOVE_GUIDANCE_MAX_CHARS).optional(),
    avoidWhen: z.string().trim().max(MOVE_GUIDANCE_MAX_CHARS).optional(),
    carries: MoveCarriesSchema.optional(),
    family: MoveFamilySchema.optional(),
    slots: z.array(MoveSlotSchema),
    variants: z.array(z.string().trim().min(1).max(60)).min(1),
    beats: z.array(MoveBeatSchema).min(1),
    startBuild: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const slotNames = new Set<string>();
    for (const [index, slot] of value.slots.entries()) {
      if (slotNames.has(slot.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['slots', index, 'name'],
          message: `Duplicate slot name "${slot.name}"`,
        });
      }
      slotNames.add(slot.name);
    }

    const beatNames = new Set<string>();
    for (const [index, beat] of value.beats.entries()) {
      if (beatNames.has(beat.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['beats', index, 'name'],
          message: `Duplicate beat name "${beat.name}"`,
        });
      }
      beatNames.add(beat.name);
    }
  });

export const CreateMoveOutputSchema = z.object({
  move: MoveDetailSchema,
  runId: z.string().min(1).nullable(),
});

export const GetMoveInputSchema = z.object({
  moveId: z.string().min(1),
});

export const BuildMoveVersionInputSchema = z.object({
  versionId: z.string().min(1),
  notes: z.string().trim().max(MOVE_NOTES_MAX_CHARS).optional(),
});

export const BuildMoveVersionOutputSchema = z.object({
  runId: z.string().min(1),
  version: MoveVersionDetailSchema,
});

export const ApproveMoveVersionInputSchema = z.object({
  versionId: z.string().min(1),
  note: z.string().trim().max(MOVE_NOTES_MAX_CHARS).optional(),
});

export const ApproveMoveVersionOutputSchema = z.object({
  ok: z.boolean(),
  runId: z.string().min(1).nullable(),
  status: MoveVersionStatusSchema,
});

export const RejectMoveVersionInputSchema = z.object({
  versionId: z.string().min(1),
  note: z.string().trim().max(MOVE_NOTES_MAX_CHARS).optional(),
});

export const RejectMoveVersionOutputSchema = z.object({
  ok: z.boolean(),
  version: MoveVersionDetailSchema,
});

export const ReviseMoveInputSchema = z.object({
  moveId: z.string().min(1),
  notes: z.string().trim().min(1).max(MOVE_NOTES_MAX_CHARS),
});

export const ReviseMoveOutputSchema = z.object({
  runId: z.string().min(1),
  version: MoveVersionDetailSchema,
});

export const RetryMoveBuildInputSchema = z.object({
  versionId: z.string().min(1),
});

export const RetryMoveBuildOutputSchema = z.object({
  runId: z.string().min(1),
  failedTask: z.string().min(1),
});

export const MoveEventsInputSchema = z.object({
  versionId: z.string().min(1),
  afterSeq: z.number().int().nonnegative().optional(),
});

export const CreateMoveUseInputSchema = z.object({
  moveVersionId: z.string().min(1),
  cutRef: z.string().trim().min(1).max(120),
  episodeId: z.string().min(1).optional(),
  variant: z.string().trim().min(1).max(60),
  fills: z.array(MoveSlotFillSchema),
  anchors: z.array(BeatAnchorSchema),
});

export const ListMoveUsesInputSchema = z.object({
  versionId: z.string().min(1),
});

export const ListMoveUsesOutputSchema = z.array(MoveUseSchema);

export type EvidenceType = z.infer<typeof EvidenceTypeSchema>;
export type MoveCarries = z.infer<typeof MoveCarriesSchema>;
export type MoveFamily = z.infer<typeof MoveFamilySchema>;
export type MaterialKind = z.infer<typeof MaterialKindSchema>;
export type BeatAnchorKind = z.infer<typeof BeatAnchorKindSchema>;
export type TimingToken = z.infer<typeof TimingTokenSchema>;
export type MoveVersionStatus = z.infer<typeof MoveVersionStatusSchema>;
export type MoveBuildStatus = z.infer<typeof MoveBuildStatusSchema>;
export type PlaybookMoveTaskName = z.infer<typeof PlaybookMoveTaskNameSchema>;
export type MoveSlot = z.infer<typeof MoveSlotSchema>;
export type MoveBeat = z.infer<typeof MoveBeatSchema>;
export type MoveSlotFill = z.infer<typeof MoveSlotFillSchema>;
export type BeatAnchor = z.infer<typeof BeatAnchorSchema>;
export type MoveSample = z.infer<typeof MoveSampleSchema>;
export type MoveReviewRun = z.infer<typeof MoveReviewRunSchema>;
export type MoveSpec = z.infer<typeof MoveSpecSchema>;
export type MoveVersionSummary = z.infer<typeof MoveVersionSummarySchema>;
export type MoveVersionDetail = z.infer<typeof MoveVersionDetailSchema>;
export type MoveCard = z.infer<typeof MoveCardSchema>;
export type MoveDetail = z.infer<typeof MoveDetailSchema>;
export type SceneNeedInput = z.infer<typeof SceneNeedInputSchema>;
export type ResolveSceneNeedOutput = z.infer<typeof ResolveSceneNeedOutputSchema>;
export type MoveUse = z.infer<typeof MoveUseSchema>;
export type ListMovesOutput = z.infer<typeof ListMovesOutputSchema>;
export type CreateMoveInput = z.infer<typeof CreateMoveInputSchema>;
export type CreateMoveOutput = z.infer<typeof CreateMoveOutputSchema>;
export type GetMoveInput = z.infer<typeof GetMoveInputSchema>;
export type BuildMoveVersionInput = z.infer<typeof BuildMoveVersionInputSchema>;
export type BuildMoveVersionOutput = z.infer<typeof BuildMoveVersionOutputSchema>;
export type ApproveMoveVersionInput = z.infer<typeof ApproveMoveVersionInputSchema>;
export type ApproveMoveVersionOutput = z.infer<typeof ApproveMoveVersionOutputSchema>;
export type RejectMoveVersionInput = z.infer<typeof RejectMoveVersionInputSchema>;
export type RejectMoveVersionOutput = z.infer<typeof RejectMoveVersionOutputSchema>;
export type ReviseMoveInput = z.infer<typeof ReviseMoveInputSchema>;
export type ReviseMoveOutput = z.infer<typeof ReviseMoveOutputSchema>;
export type RetryMoveBuildInput = z.infer<typeof RetryMoveBuildInputSchema>;
export type RetryMoveBuildOutput = z.infer<typeof RetryMoveBuildOutputSchema>;
export type MoveEventsInput = z.infer<typeof MoveEventsInputSchema>;
export type CreateMoveUseInput = z.infer<typeof CreateMoveUseInputSchema>;
export type ListMoveUsesInput = z.infer<typeof ListMoveUsesInputSchema>;
export type ListMoveUsesOutput = z.infer<typeof ListMoveUsesOutputSchema>;
