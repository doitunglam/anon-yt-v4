import { describe, expect, it } from 'vitest';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { deriveReviewMap, planEdits, withPlanDraft } from './planDraft';

describe('plan draft', () => {
  it('[REQ-channel-038.S1] applies independent edits without mutating the confirmed plan', () => {
    const channel = makeDefaultChannelDetail();
    const original = structuredClone(channel.outputPlan);
    const script = original.types.find((type) => type.step === 'script')!;
    const gate = planEdits.setStepReview('script', 'auto')(channel.outputPlan);
    const actor = planEdits.toggleApprover(script.id)(gate);
    const salvage = planEdits.setSalvage('manual')(actor);
    const order = planEdits.setOrder([...salvage.types].reverse())(salvage);

    expect(channel.outputPlan).toEqual(original);
    expect(
      gate.types
        .filter((type) => type.step === 'script')
        .every((type) => type.approver === 'agent'),
    ).toBe(true);
    expect(actor.types.find((type) => type.id === script.id)?.approver).toBe('owner');
    expect(salvage.salvage).toBe('manual');
    expect(order.types.map((type) => type.id)).toEqual(
      salvage.types.map((type) => type.id).reverse(),
    );
  });

  it('[REQ-channel-038.S1] derives each step review from its owner-approved outputs', () => {
    const channel = makeDefaultChannelDetail();
    const plan = planEdits.setStepReview('script', 'auto')(channel.outputPlan);
    const map = deriveReviewMap(plan);
    for (const step of map.steps) {
      const outputs = plan.types.filter((type) => type.step === step.step);
      const owners = outputs.filter((type) => type.approver === 'owner').length;
      expect(step).toEqual({
        step: step.step,
        mode: owners ? 'owner' : 'auto',
        outputCount: outputs.length,
        ownerApprovedCount: owners,
      });
    }
    expect(map.fullVibe).toBe(map.steps.every((step) => step.mode === 'auto'));
    expect(withPlanDraft(channel, plan)).toEqual({ ...channel, outputPlan: plan, reviewMap: map });
    expect(withPlanDraft(channel, null)).toBe(channel);
  });
  it('[REQ-channel-038.S2] preserves newer output properties when applying an order', () => {
    const plan = makeDefaultChannelDetail().outputPlan;
    const order = [...plan.types].reverse();
    const id = plan.types[0]!.id;
    const changed = planEdits.toggleApprover(id)(plan);
    const reordered = planEdits.setOrder(order)(changed);
    expect(reordered.types.map((type) => type.id)).toEqual(order.map((type) => type.id));
    expect(reordered.types.find((type) => type.id === id)?.approver).toBe(
      changed.types.find((type) => type.id === id)?.approver,
    );
  });
});
