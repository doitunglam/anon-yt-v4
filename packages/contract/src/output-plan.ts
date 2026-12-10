import { STEP_IDS, type OutputPlan, type ReviewMap } from './channel-schemas.js';

/** Review modes are derived from the outputs that require the owner's approval. */
export function deriveReviewMap(plan: OutputPlan): ReviewMap {
  const steps = STEP_IDS.map((step) => {
    const outputs = plan.types.filter((type) => type.step === step);
    const ownerApprovedCount = outputs.filter((type) => type.approver === 'owner').length;
    return {
      step,
      mode: ownerApprovedCount > 0 ? ('owner' as const) : ('auto' as const),
      outputCount: outputs.length,
      ownerApprovedCount,
    };
  });
  return { steps, fullVibe: steps.every((step) => step.mode === 'auto') };
}

/** Compare JSON values structurally, with object key order ignored and array order preserved. */
function equalValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => equalValue(value, b[index]))
    );
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && equalValue(left[key], right[key]))
  );
}

/** Plan CAS equality; settings keys have no ordering, and output ordering matters. */
export function outputPlanEquals(a: OutputPlan, b: OutputPlan): boolean {
  return (
    a.salvage === b.salvage &&
    a.types.length === b.types.length &&
    a.types.every((left, index) => {
      const right = b.types[index]!;
      return (
        left.id === right.id &&
        left.name === right.name &&
        left.kind === right.kind &&
        left.step === right.step &&
        left.brief === right.brief &&
        equalValue(left.checklist, right.checklist) &&
        equalValue(left.partChecklist, right.partChecklist) &&
        left.approver === right.approver &&
        equalValue(left.settings ?? {}, right.settings ?? {})
      );
    })
  );
}
