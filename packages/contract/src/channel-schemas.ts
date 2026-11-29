import { z } from 'zod';

export const STEP_IDS = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;
export const StepIdSchema = z.enum(STEP_IDS);

export const NICHE_IDS = ['finance', 'custom'] as const;
export const NicheIdSchema = z.enum(NICHE_IDS);

export const APPROVERS = ['agent', 'owner'] as const;
export const ApproverSchema = z.enum(APPROVERS);

export const SALVAGE_MODES = ['ai', 'manual'] as const;
export const SalvageModeSchema = z.enum(SALVAGE_MODES);

export const STEP_REVIEW_MODES = ['owner', 'auto'] as const;
export const StepReviewModeSchema = z.enum(STEP_REVIEW_MODES);

export const OUTPUT_KIND_IDS = [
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
] as const;
export const OutputKindIdSchema = z.enum(OUTPUT_KIND_IDS);

export const FIELD_LEVELS = ['channel', 'series', 'episode'] as const;
export const FieldLevelSchema = z.enum(FIELD_LEVELS);

export const FIELD_KINDS = ['text', 'lines'] as const;
export const FieldKindSchema = z.enum(FIELD_KINDS);

export const FIELD_FILLED_BY = ['owner', 'ai'] as const;
export const FieldFilledBySchema = z.enum(FIELD_FILLED_BY);

export const LEAN_DESCRIPTION_MAX_CHARS = 500;
export const LEAN_DESCRIPTION_MAX_SENTENCES = 3;
export const LEAN_DESCRIPTION_ERROR =
  'Description must be lean (at most 3 sentences and 500 characters)';

const COMMON_ABBREVIATIONS =
  /\b(?:e\.g|i\.e|vs|mr|mrs|ms|dr|prof|inc|ltd|corp|co|jr|sr|st|etc|no|fig|approx)\./gi;
const DOTTED_INITIALS = /\b(?:[A-Za-z]\.){2,}/g;

export function countSentences(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }

  const normalized = trimmed
    .replace(DOTTED_INITIALS, (match) => match.replace(/\./g, ''))
    .replace(COMMON_ABBREVIATIONS, (match) => match.slice(0, -1));

  return normalized
    .split(/[.!?]+(?:\s+|$)/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0).length;
}

export const LeanDescriptionSchema = z
  .string()
  .trim()
  .max(LEAN_DESCRIPTION_MAX_CHARS, LEAN_DESCRIPTION_ERROR)
  .refine((value) => countSentences(value) <= LEAN_DESCRIPTION_MAX_SENTENCES, {
    message: LEAN_DESCRIPTION_ERROR,
  });

export const OutputTypeSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  kind: OutputKindIdSchema,
  step: StepIdSchema,
  brief: z.string().default(''),
  checklist: z.array(z.string()).default([]),
  partChecklist: z.array(z.string()).default([]),
  approver: ApproverSchema,
  settings: z.record(z.string(), z.unknown()).default({}),
});

export const OutputTypeInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(120),
  kind: OutputKindIdSchema,
  step: StepIdSchema,
  brief: z.string().default(''),
  checklist: z.array(z.string()).default([]),
  partChecklist: z.array(z.string()).default([]),
  approver: ApproverSchema,
  settings: z.record(z.string(), z.unknown()).default({}),
});

export const OutputPlanSchema = z.object({
  types: z.array(OutputTypeSchema),
  salvage: SalvageModeSchema,
});

export const PlanProblemSchema = z.object({
  code: z.string().min(1),
  typeId: z.string().min(1).optional(),
  message: z.string().min(1),
});

export const PlanValidationSchema = z.object({
  valid: z.boolean(),
  refusal: z.string().nullable(),
  problems: z.array(PlanProblemSchema),
});

export const ReviewMapStepSchema = z.object({
  step: StepIdSchema,
  mode: StepReviewModeSchema,
  outputCount: z.number().int().nonnegative(),
  ownerApprovedCount: z.number().int().nonnegative(),
});

export const ReviewMapSchema = z.object({
  steps: z.array(ReviewMapStepSchema),
  fullVibe: z.boolean(),
});

export const StepMetadataSchema = z.object({
  id: StepIdSchema,
  order: z.number().int().min(1).max(5),
  label: z.string().min(1),
});

export const OutputKindMetadataSchema = z.object({
  id: OutputKindIdSchema,
  label: z.string().min(1),
  step: z.union([StepIdSchema, z.literal('any')]),
  parts: z.boolean(),
  needs: z.array(OutputKindIdSchema),
  max: z.number().int().positive().nullable(),
  defaultChecklist: z.array(z.string()),
  defaultPartChecklist: z.array(z.string()),
});

export const PresetSummarySchema = z.object({
  id: NicheIdSchema,
  label: z.string().min(1),
  description: z.string(),
  outputCount: z.number().int().nonnegative(),
});

export const ListPresetsOutputSchema = z.object({
  presets: z.array(PresetSummarySchema),
  steps: z.array(StepMetadataSchema),
  outputKinds: z.array(OutputKindMetadataSchema),
});

export const FieldDefinitionSchema = z.object({
  key: z.string().min(1),
  label: z.string().trim().min(1).max(120),
  level: FieldLevelSchema,
  kind: FieldKindSchema,
  filledBy: FieldFilledBySchema,
  instruction: z.string().default(''),
  givenTo: z.array(z.string().min(1)).default([]),
  removed: z.boolean(),
});

export const FieldDefinitionInputSchema = z.object({
  key: z.string().min(1).optional(),
  label: z.string().trim().min(1).max(120),
  kind: FieldKindSchema,
  filledBy: FieldFilledBySchema,
  instruction: z.string().default(''),
  givenTo: z.array(z.string().min(1)).default([]),
});

export const FieldValueSchema = z.union([z.string(), z.array(z.string())]);
export const FieldValuesMapSchema = z.record(z.string(), FieldValueSchema);
export const FieldValuePatchSchema = z.record(z.string(), z.union([FieldValueSchema, z.null()]));

export const ChannelActivitySummarySchema = z.object({
  producing: z.boolean(),
  waitingCount: z.number().int().nonnegative(),
  activeItemsCount: z.number().int().nonnegative(),
});

export const ChannelSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  niche: NicheIdSchema,
  description: z.string(),
  language: z.string().min(1),
  outputCount: z.number().int().nonnegative(),
  planValid: z.boolean(),
  planRefusal: z.string().nullable(),
  ownerGateCount: z.number().int().nonnegative(),
  fullVibe: z.boolean(),
  fieldCount: z.number().int().nonnegative(),
  activity: ChannelActivitySummarySchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ListChannelsOutputSchema = z.array(ChannelSummarySchema);

export const ChannelDetailSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  niche: NicheIdSchema,
  description: z.string(),
  language: z.string().min(1),
  outputPlan: OutputPlanSchema,
  planValidation: PlanValidationSchema,
  reviewMap: ReviewMapSchema,
  fieldDefinitions: z.array(FieldDefinitionSchema),
  channelFieldValues: FieldValuesMapSchema,
  activity: ChannelActivitySummarySchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const CreateChannelInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  niche: NicheIdSchema,
  description: LeanDescriptionSchema.optional(),
  language: z.string().trim().min(1).max(60).optional(),
});

export const GetChannelInputSchema = z.object({
  channelId: z.string().min(1),
});

export const UpdateChannelInputSchema = z.object({
  channelId: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  description: LeanDescriptionSchema.optional(),
  language: z.string().trim().min(1).max(60).optional(),
});

export const DeleteChannelInputSchema = z.object({
  channelId: z.string().min(1),
});

export const UpdateOutputPlanInputSchema = z.object({
  channelId: z.string().min(1),
  types: z.array(OutputTypeInputSchema),
  salvage: SalvageModeSchema.optional(),
});

export const SetStepReviewInputSchema = z.object({
  channelId: z.string().min(1),
  step: StepIdSchema,
  mode: StepReviewModeSchema,
});

export const SetFieldDefinitionsInputSchema = z.object({
  channelId: z.string().min(1),
  level: FieldLevelSchema,
  definitions: z.array(FieldDefinitionInputSchema),
});

export const GetFieldValuesInputSchema = z.object({
  channelId: z.string().min(1),
  level: FieldLevelSchema,
  entityId: z.string().min(1),
});

export const SetFieldValuesInputSchema = z.object({
  channelId: z.string().min(1),
  level: FieldLevelSchema,
  entityId: z.string().min(1),
  values: FieldValuePatchSchema,
});

export const FieldValuesOutputSchema = z.object({
  channelId: z.string().min(1),
  level: FieldLevelSchema,
  entityId: z.string().min(1),
  values: FieldValuesMapSchema,
});

export type StepId = z.infer<typeof StepIdSchema>;
export type NicheId = z.infer<typeof NicheIdSchema>;
export type Approver = z.infer<typeof ApproverSchema>;
export type SalvageMode = z.infer<typeof SalvageModeSchema>;
export type StepReviewMode = z.infer<typeof StepReviewModeSchema>;
export type OutputKindId = z.infer<typeof OutputKindIdSchema>;
export type FieldLevel = z.infer<typeof FieldLevelSchema>;
export type FieldKind = z.infer<typeof FieldKindSchema>;
export type FieldFilledBy = z.infer<typeof FieldFilledBySchema>;
export type OutputType = z.infer<typeof OutputTypeSchema>;
export type OutputTypeInput = z.infer<typeof OutputTypeInputSchema>;
export type OutputPlan = z.infer<typeof OutputPlanSchema>;
export type PlanProblem = z.infer<typeof PlanProblemSchema>;
export type PlanValidation = z.infer<typeof PlanValidationSchema>;
export type ReviewMapStep = z.infer<typeof ReviewMapStepSchema>;
export type ReviewMap = z.infer<typeof ReviewMapSchema>;
export type StepMetadata = z.infer<typeof StepMetadataSchema>;
export type OutputKindMetadata = z.infer<typeof OutputKindMetadataSchema>;
export type PresetSummary = z.infer<typeof PresetSummarySchema>;
export type ListPresetsOutput = z.infer<typeof ListPresetsOutputSchema>;
export type FieldDefinition = z.infer<typeof FieldDefinitionSchema>;
export type FieldDefinitionInput = z.infer<typeof FieldDefinitionInputSchema>;
export type FieldValue = z.infer<typeof FieldValueSchema>;
export type FieldValuesMap = z.infer<typeof FieldValuesMapSchema>;
export type FieldValuePatch = z.infer<typeof FieldValuePatchSchema>;
export type ChannelActivitySummary = z.infer<typeof ChannelActivitySummarySchema>;
export type ChannelSummary = z.infer<typeof ChannelSummarySchema>;
export type ListChannelsOutput = z.infer<typeof ListChannelsOutputSchema>;
export type ChannelDetail = z.infer<typeof ChannelDetailSchema>;
export type CreateChannelInput = z.infer<typeof CreateChannelInputSchema>;
export type GetChannelInput = z.infer<typeof GetChannelInputSchema>;
export type UpdateChannelInput = z.infer<typeof UpdateChannelInputSchema>;
export type DeleteChannelInput = z.infer<typeof DeleteChannelInputSchema>;
export type UpdateOutputPlanInput = z.infer<typeof UpdateOutputPlanInputSchema>;
export type SetStepReviewInput = z.infer<typeof SetStepReviewInputSchema>;
export type SetFieldDefinitionsInput = z.infer<typeof SetFieldDefinitionsInputSchema>;
export type GetFieldValuesInput = z.infer<typeof GetFieldValuesInputSchema>;
export type SetFieldValuesInput = z.infer<typeof SetFieldValuesInputSchema>;
export type FieldValuesOutput = z.infer<typeof FieldValuesOutputSchema>;
