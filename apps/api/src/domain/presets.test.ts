import { describe, expect, it } from 'vitest';
import { validateOutputPlan } from './output-kinds.js';
import {
  financePresetPlan,
  listPresetsMetadata,
  presetFieldsForNiche,
  presetPlanForNiche,
} from './presets.js';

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

  it('[REQ-channel-031.S1] listPresetsMetadata returns custom-field presets for finance (8) and custom (4)', () => {
    const meta = listPresetsMetadata();
    const finance = meta.presets.find((p) => p.id === 'finance') as
      (Record<string, unknown> & { fields?: Array<Record<string, unknown>> }) | undefined;
    const custom = meta.presets.find((p) => p.id === 'custom') as
      (Record<string, unknown> & { fields?: Array<Record<string, unknown>> }) | undefined;

    expect(finance?.fields).toHaveLength(8);
    expect(finance?.fields?.map((f) => [f.level, f.label, f.filledBy])).toEqual([
      ['channel', 'Target audience', 'owner'],
      ['channel', 'Disclaimer tagline', 'owner'],
      ['channel', 'House tone', 'owner'],
      ['series', 'Core thesis', 'owner'],
      ['series', 'Key tickers', 'owner'],
      ['episode', 'Episode angle', 'owner'],
      ['episode', 'Primary sources', 'owner'],
      ['episode', 'Key numbers', 'owner'],
    ]);
    expect(finance?.fields?.every((f) => Array.isArray(f.givenTo) && f.givenTo.length === 0)).toBe(
      true,
    );

    expect(custom?.fields).toHaveLength(4);
    expect(custom?.fields?.map((f) => [f.level, f.label, f.filledBy])).toEqual([
      ['channel', 'Target audience', 'owner'],
      ['channel', 'House tone', 'owner'],
      ['series', 'Series premise', 'owner'],
      ['episode', 'Episode focus', 'owner'],
    ]);
    expect(custom?.fields?.every((f) => Array.isArray(f.givenTo) && f.givenTo.length === 0)).toBe(
      true,
    );
  });

  it('[REQ-channel-031.S4] every preset field of every niche carries a non-blank description distinct from its label', () => {
    const meta = listPresetsMetadata();
    const listed = meta.presets.flatMap((preset) =>
      ((preset as { fields?: Array<{ label: string; instruction: string }> }).fields ?? []).map(
        (field) => ({ niche: preset.id, label: field.label, instruction: field.instruction }),
      ),
    );
    expect(listed).toHaveLength(12);
    const seeded = (['finance', 'custom'] as const).flatMap((niche) =>
      presetFieldsForNiche(niche).map((field) => ({
        niche,
        label: field.label,
        instruction: field.instruction,
      })),
    );
    expect(seeded).toHaveLength(12);

    for (const field of [...listed, ...seeded]) {
      expect(
        field.instruction.trim().length,
        `${field.niche} preset field "${field.label}" has a blank description`,
      ).toBeGreaterThan(0);
      expect(field.instruction.trim().toLowerCase()).not.toBe(field.label.toLowerCase());
    }
  });
});
