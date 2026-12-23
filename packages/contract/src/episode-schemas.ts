import { z } from 'zod';
import {
  BeatAnchorSchema,
  EvidenceTypeSchema,
  MoveBeatSchema,
  MoveSlotFillSchema,
  MoveSlotSchema,
} from './playbook-schemas.js';
import {
  EpisodeStatusSchema,
  ReviewRoundSchema,
  SeriesPlanStatusSchema,
} from './series-schemas.js';

export const EPISODE_STEP_IDS = ['investigation', 'script', 'material', 'assembly'] as const;
export const EpisodeStepIdSchema = z.enum(EPISODE_STEP_IDS);

export const EPISODE_STEP_STATES = [
  'waiting',
  'running',
  'held',
  'done',
  'failed',
  'outdated',
] as const;
export const EpisodeStepStateSchema = z.enum(EPISODE_STEP_STATES);

export const EPISODE_OUTPUT_STATUSES = [
  'drafting',
  'proposed',
  'approved',
  'outdated',
  'skipped',
  'failed',
] as const;
export const EpisodeOutputStatusSchema = z.enum(EPISODE_OUTPUT_STATUSES);

export const EPISODE_TASK_NAME_REGEX =
  /^episode\.(investigation|script|material|assembly)\.[a-z-]+$/;
export const EpisodeTaskNameSchema = z
  .string()
  .regex(EPISODE_TASK_NAME_REGEX, 'Invalid episode task');

export const CUT_STATUSES = ['planned', 'waiting-move', 'composed'] as const;
export const CutStatusSchema = z.enum(CUT_STATUSES);

// --- Output content -------------------------------------------------------

export const ChapterSchema = z.object({
  order: z.number().int().positive(),
  title: z.string(),
  text: z.string(),
  spokenText: z.string(),
});

export const ScriptContentSchema = z.object({
  chapters: z.array(ChapterSchema).min(1),
});

export const NarrationWordSchema = z.object({
  text: z.string(),
  startSec: z.number(),
  endSec: z.number(),
});

export const NarrationSchema = z.object({
  chapterOrder: z.number().int().positive(),
  audioRef: z.string().nullable(),
  durationSec: z.number(),
  words: z.array(NarrationWordSchema),
});

export const VoiceOverContentSchema = z.object({
  chapters: z.array(NarrationSchema),
});

export const FactSheetContentSchema = z.object({
  focalPoint: z.string(),
  facts: z.array(z.object({ claim: z.string(), source: z.string() })),
});

export const ShotListContentSchema = z.object({
  cutIds: z.array(z.string()),
});

export const MovesContentSchema = z.object({
  cuts: z.array(
    z.object({
      cutId: z.string(),
      outcome: z.enum(['pulled', 'created']),
      moveId: z.string(),
      moveVersionId: z.string(),
      moveUseId: z.string().nullable(),
    }),
  ),
});

export const CutRendersContentSchema = z.object({
  cuts: z.array(
    z.object({
      cutId: z.string(),
      startFrame: z.number().int().nonnegative(),
      durationFrames: z.number().int().positive(),
    }),
  ),
});

export const VideoContentSchema = z.object({
  draft: z.object({
    path: z.string(),
    durationSec: z.number(),
    renderedAt: z.string(),
  }),
});

export const DocumentContentSchema = z.object({
  text: z.string(),
});

// --- Entities -------------------------------------------------------------

export const EpisodeOutputSchema = z.object({
  id: z.string().min(1),
  episodeId: z.string().min(1),
  outputTypeId: z.string().min(1),
  step: EpisodeStepIdSchema,
  kind: z.string().min(1),
  name: z.string().min(1),
  approver: z.enum(['agent', 'owner']),
  status: EpisodeOutputStatusSchema,
  approvedBy: z.enum(['agent', 'owner']).nullable(),
  content: z.unknown().nullable(),
  reviewRun: z
    .object({
      passed: z.boolean(),
      rounds: z.array(ReviewRoundSchema.or(z.unknown())),
    })
    .nullable(),
  checklist: z.array(z.string()),
  note: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const EpisodeStepViewSchema = z.object({
  step: EpisodeStepIdSchema,
  state: EpisodeStepStateSchema,
  round: z.number().int().nonnegative(),
  outputs: z.array(EpisodeOutputSchema),
});

export const CutSchema = z.object({
  id: z.string().min(1),
  chapterOrder: z.number().int().positive(),
  order: z.number().int().nonnegative(),
  wordStart: z.number().int().nonnegative(),
  wordEnd: z.number().int().nonnegative(),
  startSec: z.number(),
  endSec: z.number(),
  narration: z.string(),
  sceneNeed: z.object({
    intent: z.string(),
    feel: z.string().optional(),
    evidence: EvidenceTypeSchema,
    materialKinds: z.array(z.string()).optional(),
    anchors: z.array(z.object({ beat: z.string(), wordIndex: z.number().int() })).optional(),
  }),
  moveVersionId: z.string().nullable(),
  moveUseId: z.string().nullable(),
  status: CutStatusSchema,
});

export const EpisodeDetailSchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  channelId: z.string().min(1),
  order: z.number().int().positive(),
  title: z.string().min(1),
  question: z.string(),
  pitch: z.string(),
  status: EpisodeStatusSchema,
  linePosition: z.number().int().positive().nullable(),
  currentStep: EpisodeStepIdSchema.nullable(),
  activeRunId: z.string().nullable(),
  failedTask: z.string().nullable(),
  failedError: z.string().nullable(),
  checklistExhausted: z.boolean(),
  topic: z.object({ seriesPlanStatus: SeriesPlanStatusSchema }),
  steps: z.array(EpisodeStepViewSchema),
  cuts: z.array(CutSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const EpisodeCompositionPropsSchema = z.object({
  fps: z.literal(30),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  durationInFrames: z.number().int().nonnegative(),
  chapters: z.array(
    z.object({
      order: z.number().int().positive(),
      audioRef: z.string().nullable(),
      startFrame: z.number().int().nonnegative(),
      words: z.array(z.object({ text: z.string(), startFrame: z.number().int().nonnegative() })),
    }),
  ),
  cuts: z.array(
    z.object({
      cutId: z.string(),
      startFrame: z.number().int().nonnegative(),
      durationFrames: z.number().int().positive(),
      version: z.object({
        slots: z.array(MoveSlotSchema),
        variants: z.array(z.string()).min(1),
        beats: z.array(MoveBeatSchema).min(1),
      }),
      use: z.object({
        variant: z.string(),
        fills: z.array(MoveSlotFillSchema),
        anchors: z.array(BeatAnchorSchema),
      }),
    }),
  ),
});

/** The ranges and starting values of the production settings (`REQ-video-ui-009`). */
export const EPISODES_IN_PRODUCTION_LIMITS = { min: 1, max: 10, default: 1 } as const;
/** How many times agents check (and rewrite) their work in one run. */
export const REVIEW_ROUNDS_LIMITS = { min: 1, max: 5, default: 3 } as const;

const intWithin = (limits: { min: number; max: number }) =>
  z.number().int().min(limits.min).max(limits.max);

export const ProductionSettingsSchema = z.object({
  episodesInProduction: intWithin(EPISODES_IN_PRODUCTION_LIMITS),
  seriesPlanReviewRounds: intWithin(REVIEW_ROUNDS_LIMITS),
  playbookMoveReviewRounds: intWithin(REVIEW_ROUNDS_LIMITS),
  episodeReviewRounds: intWithin(REVIEW_ROUNDS_LIMITS),
});

// --- Procedure inputs / outputs -------------------------------------------

export const GetEpisodeInputSchema = z.object({
  episodeId: z.string().min(1),
});

export const ProduceEpisodeInputSchema = z.object({
  episodeId: z.string().min(1),
});

export const ProduceEpisodeOutputSchema = z.object({
  runId: z.string().min(1),
  episode: EpisodeDetailSchema,
});

export const ApproveEpisodeOutputInputSchema = z.object({
  episodeId: z.string().min(1),
  outputId: z.string().min(1),
  note: z.string().optional(),
});

export const ApproveEpisodeOutputOutputSchema = z.object({
  ok: z.boolean(),
  episode: EpisodeDetailSchema,
});

export const ReworkEpisodeInputSchema = z.object({
  episodeId: z.string().min(1),
  step: EpisodeStepIdSchema,
  notes: z.string().trim().min(1),
});

export const ReworkEpisodeOutputSchema = z.object({
  runId: z.string().min(1),
  episode: EpisodeDetailSchema,
});

export const RetryEpisodeInputSchema = z.object({
  episodeId: z.string().min(1),
});

export const RetryEpisodeOutputSchema = z.object({
  runId: z.string().min(1),
  failedTask: z.string().min(1),
});

export const CancelEpisodeInputSchema = z.object({
  episodeId: z.string().min(1),
});

export const CancelEpisodeOutputSchema = z.object({
  ok: z.boolean(),
  episode: EpisodeDetailSchema,
});

export const EpisodeEventsInputSchema = z.object({
  episodeId: z.string().min(1),
  afterSeq: z.number().int().nonnegative().optional(),
});

export const EpisodeCompositionInputSchema = z.object({
  episodeId: z.string().min(1),
});

/** Only the changed values are sent; at least one is required. */
export const UpdateProductionSettingsInputSchema = ProductionSettingsSchema.partial().refine(
  (input) => Object.values(input).some((value) => value !== undefined),
  { message: 'Send at least one setting' },
);

export type EpisodeStepId = z.infer<typeof EpisodeStepIdSchema>;
export type EpisodeStepState = z.infer<typeof EpisodeStepStateSchema>;
export type EpisodeOutputStatus = z.infer<typeof EpisodeOutputStatusSchema>;
export type CutStatus = z.infer<typeof CutStatusSchema>;
export type Chapter = z.infer<typeof ChapterSchema>;
export type ScriptContent = z.infer<typeof ScriptContentSchema>;
export type Narration = z.infer<typeof NarrationSchema>;
export type VoiceOverContent = z.infer<typeof VoiceOverContentSchema>;
export type FactSheetContent = z.infer<typeof FactSheetContentSchema>;
export type ShotListContent = z.infer<typeof ShotListContentSchema>;
export type MovesContent = z.infer<typeof MovesContentSchema>;
export type CutRendersContent = z.infer<typeof CutRendersContentSchema>;
export type VideoContent = z.infer<typeof VideoContentSchema>;
export type DocumentContent = z.infer<typeof DocumentContentSchema>;
export type EpisodeOutput = z.infer<typeof EpisodeOutputSchema>;
export type EpisodeStepView = z.infer<typeof EpisodeStepViewSchema>;
export type Cut = z.infer<typeof CutSchema>;
export type EpisodeDetail = z.infer<typeof EpisodeDetailSchema>;
export type EpisodeCompositionProps = z.infer<typeof EpisodeCompositionPropsSchema>;
export type ProductionSettings = z.infer<typeof ProductionSettingsSchema>;
export type GetEpisodeInput = z.infer<typeof GetEpisodeInputSchema>;
export type ProduceEpisodeInput = z.infer<typeof ProduceEpisodeInputSchema>;
export type ProduceEpisodeOutput = z.infer<typeof ProduceEpisodeOutputSchema>;
export type ApproveEpisodeOutputInput = z.infer<typeof ApproveEpisodeOutputInputSchema>;
export type ApproveEpisodeOutputOutput = z.infer<typeof ApproveEpisodeOutputOutputSchema>;
export type ReworkEpisodeInput = z.infer<typeof ReworkEpisodeInputSchema>;
export type ReworkEpisodeOutput = z.infer<typeof ReworkEpisodeOutputSchema>;
export type RetryEpisodeInput = z.infer<typeof RetryEpisodeInputSchema>;
export type RetryEpisodeOutput = z.infer<typeof RetryEpisodeOutputSchema>;
export type CancelEpisodeInput = z.infer<typeof CancelEpisodeInputSchema>;
export type CancelEpisodeOutput = z.infer<typeof CancelEpisodeOutputSchema>;
export type EpisodeEventsInput = z.infer<typeof EpisodeEventsInputSchema>;
export type EpisodeCompositionInput = z.infer<typeof EpisodeCompositionInputSchema>;
export type UpdateProductionSettingsInput = z.infer<typeof UpdateProductionSettingsInputSchema>;
