import {
  STEP_IDS,
  type Approver,
  type ChannelDetail,
  type OutputPlan,
  type ReviewMap,
  type SalvageMode,
  type StepId,
  type StepReviewMode,
} from '@aio/contract';

/**
 * Pure edits a passive control applies to the plan the page shows (`RULE-passive-submit`).
 * Each returns a new plan; the write hook batches them into one `updateOutputPlan`.
 */
export const planEdits = {
  /** The step gate: every output of the step is approved by the owner (`owner`) or the agent. */
  setStepReview:
    (step: StepId, mode: StepReviewMode) =>
    (plan: OutputPlan): OutputPlan => {
      const approver: Approver = mode === 'owner' ? 'owner' : 'agent';
      return {
        ...plan,
        types: plan.types.map((type) => (type.step === step ? { ...type, approver } : type)),
      };
    },
  toggleApprover:
    (outputId: string) =>
    (plan: OutputPlan): OutputPlan => ({
      ...plan,
      types: plan.types.map((type) =>
        type.id === outputId
          ? { ...type, approver: type.approver === 'owner' ? 'agent' : 'owner' }
          : type,
      ),
    }),
  setSalvage:
    (salvage: SalvageMode) =>
    (plan: OutputPlan): OutputPlan => ({ ...plan, salvage }),
  setOrder:
    (types: OutputPlan['types']) =>
    (plan: OutputPlan): OutputPlan => {
      const current = new Map(plan.types.map((type) => [type.id, type]));
      const ordered = types.flatMap((type) => {
        const item = current.get(type.id);
        if (!item) return [];
        current.delete(type.id);
        return [{ ...item, step: type.step }];
      });
      return { ...plan, types: [...ordered, ...current.values()] };
    },
};

/** The review map the server derives from a plan (`deriveReviewMap` in the API), for the view. */
export function deriveReviewMap(plan: OutputPlan): ReviewMap {
  const steps = STEP_IDS.map((step) => {
    const stepOutputs = plan.types.filter((type) => type.step === step);
    const ownerApprovedCount = stepOutputs.filter((type) => type.approver === 'owner').length;
    return {
      step,
      mode: (ownerApprovedCount > 0 ? 'owner' : 'auto') as StepReviewMode,
      outputCount: stepOutputs.length,
      ownerApprovedCount,
    };
  });
  return { steps, fullVibe: steps.every((step) => step.mode === 'auto') };
}

/** The channel the page renders: the server's channel with the unsent passive draft applied. */
export function withPlanDraft(channel: ChannelDetail, draft: OutputPlan | null): ChannelDetail {
  if (!draft) return channel;
  return { ...channel, outputPlan: draft, reviewMap: deriveReviewMap(draft) };
}
