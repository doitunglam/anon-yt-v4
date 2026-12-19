import { describe, expect, it } from 'vitest';
import {
  DIFF_FIELD_LABELS,
  WORKFLOW_STEP_LABELS,
  diffFieldLabel,
  workflowStepLabel,
} from './labels';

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

describe('assistant-panel diff field labels', () => {
  it('maps every built-in channel, series, move, and episode field to its edit-screen label', () => {
    const entries = Object.entries(DIFF_FIELD_LABELS);
    expect(entries.length).toBeGreaterThanOrEqual(18);
    for (const [compound, label] of entries) {
      const [kind, field] = compound.split('.') as [
        'channel' | 'series' | 'move' | 'episode',
        string,
      ];
      expect(diffFieldLabel(kind, field)).toBe(label);
      expect(label).not.toMatch(/^[a-z][a-zA-Z0-9_.-]*$/);
    }
    expect(diffFieldLabel('channel', 'description')).toBe('Description');
    expect(diffFieldLabel('series', 'episodeCount')).toBe('Episode target');
  });

  it('resolves custom attribute fields by the owner-defined label', () => {
    expect(diffFieldLabel('channel', 'tagline', { tagline: 'Tagline' })).toBe('Tagline');
    expect(diffFieldLabel('series', 'target_audience', { target_audience: 'Target audience' })).toBe(
      'Target audience',
    );
  });

  it('fails loudly in dev/test when an unknown built-in diff field is passed', () => {
    expect(() => diffFieldLabel('channel', 'unknownField')).toThrow(
      'Unknown diff field "unknownField" for channel',
    );
  });
});
