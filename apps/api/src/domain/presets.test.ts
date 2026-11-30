import { describe, expect, it } from 'vitest';
import { validateOutputPlan } from './output-kinds.js';
import { financePresetPlan, presetPlanForNiche } from './presets.js';

describe('presets domain logic', () => {
  it('[REQ-channel-005.S1] seeds the complete 14-item Finance preset in step order with core checklists and valid plan', () => {
    let seq = 0;
    const plan = financePresetPlan(() => `out_${++seq}`);

    expect(plan.salvage).toBe('ai');
    expect(plan.types).toHaveLength(14);
    expect(new Set(plan.types.map((t) => t.id)).size).toBe(14);

    expect(plan.types.map((t) => [t.step, t.name, t.kind, t.approver])).toEqual([
      ['topic', 'Series plan', 'series-plan', 'owner'],
      ['investigation', 'Research', 'fact-sheet', 'owner'],
      ['investigation', 'Clippings', 'clippings', 'agent'],
      ['script', 'Script', 'script', 'owner'],
      ['script', 'Disclaimer', 'document', 'agent'],
      ['script', 'Voice-over', 'voice-over', 'agent'],
      ['script', 'Shot list', 'shot-list', 'agent'],
      ['material', 'Moves', 'moves', 'owner'],
      ['material', 'Cut renders', 'cut-renders', 'agent'],
      ['assembly', 'Video', 'video', 'owner'],
      ['assembly', 'Package', 'package', 'agent'],
      ['assembly', 'Thumbnail A', 'thumbnail', 'agent'],
      ['assembly', 'Thumbnail B', 'thumbnail', 'agent'],
      ['assembly', 'Shorts', 'shorts', 'agent'],
    ]);

    const voiceOver = plan.types.find((t) => t.kind === 'voice-over');
    const video = plan.types.find((t) => t.kind === 'video');
    expect(voiceOver?.checklist.length).toBeGreaterThan(0);
    expect(video?.checklist.length).toBeGreaterThan(0);

    const validation = validateOutputPlan(plan);
    expect(validation.valid).toBe(true);
    expect(validation.refusal).toBeNull();
    expect(validation.problems).toEqual([]);
  });

  it('[REQ-channel-001.S2] seeds an empty output plan for custom niche', () => {
    const plan = presetPlanForNiche('custom', () => 'unused');
    expect(plan).toEqual({ types: [], salvage: 'ai' });
  });
});
