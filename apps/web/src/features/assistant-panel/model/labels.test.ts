import { describe, expect, it } from 'vitest';
import { WORKFLOW_STEP_LABELS, workflowStepLabel } from './labels';

describe('assistant-panel workflow step labels', () => {
  it('maps every registered workflow actionId to a human step name without dotted identifiers', () => {
    const entries = Object.entries(WORKFLOW_STEP_LABELS);
    expect(entries.length).toBeGreaterThanOrEqual(15);
    for (const [actionId, step] of entries) {
      expect(workflowStepLabel(actionId)).toBe(step);
      expect(step).not.toMatch(/\b[a-z]+\.[a-z][A-Za-z]+\b/);
    }
  });

  it('fails loudly in dev/test when an unknown workflow actionId is passed', () => {
    expect(() => workflowStepLabel('series.unknownStep')).toThrow(
      'Unknown workflow actionId: series.unknownStep',
    );
  });
});
