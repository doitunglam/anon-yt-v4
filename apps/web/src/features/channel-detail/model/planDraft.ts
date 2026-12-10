import {
  deriveReviewMap,
  type Approver,
  type ChannelDetail,
  type OutputPlan,
  type SalvageMode,
  type StepId,
  type StepReviewMode,
} from '@aio/contract';

/**
 * Pure edits a passive control applies to the plan the page shows (`RULE-passive-submit`).
 * Each returns a new plan; the write hook batches them into one `updateOutputPlan`.
 */
export const planEdits = {
  toggleStepReview:
    (step: StepId) =>
    (plan: OutputPlan): OutputPlan => {
      const owner = plan.types.some((type) => type.step === step && type.approver === 'owner');
      return planEdits.setStepReview(step, owner ? 'auto' : 'owner')(plan);
    },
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
    (types: OutputPlan['types'], movedId: string) =>
    (plan: OutputPlan): OutputPlan => {
      const targetIndex = types.findIndex((type) => type.id === movedId);
      const moved = plan.types.find((type) => type.id === movedId);
      if (targetIndex < 0 || !moved) return plan;
      const remaining = plan.types.filter((type) => type.id !== movedId);
      const following = types
        .slice(targetIndex + 1)
        .find((type) => remaining.some((item) => item.id === type.id));
      const before = following
        ? remaining.findIndex((item) => item.id === following.id)
        : remaining.length;
      remaining.splice(before, 0, { ...moved, step: types[targetIndex]!.step });
      return { ...plan, types: remaining };
    },
};

export { deriveReviewMap } from '@aio/contract';

/** The channel the page renders: the server's channel with the unsent passive draft applied. */
export function withPlanDraft(channel: ChannelDetail, draft: OutputPlan | null): ChannelDetail {
  if (!draft) return channel;
  return { ...channel, outputPlan: draft, reviewMap: deriveReviewMap(draft) };
}
