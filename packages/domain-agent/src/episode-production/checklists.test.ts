import { describe, expect, it } from 'vitest';
import { defaultChecklistForKind } from './checklists.js';

/**
 * REQ-video-004 M1: every built output passes its checklist loop "against the output type's
 * `checklist` (or the kind's default checklist when empty)". A built kind that falls back to an
 * empty default therefore has nothing to tick, so its review can never pass and the episode stops
 * at that output (checklist-exhausted). The finance preset's `Disclaimer` is exactly that case: a
 * `document` output whose plan checklist the preset does not fill.
 */

/** The kinds the graph actually builds; the out-of-scope kinds are persisted `skipped`. */
const BUILT_KINDS = [
  'fact-sheet',
  'script',
  'voice-over',
  'shot-list',
  'moves',
  'cut-renders',
  'video',
  'document',
] as const;

describe('episode-production default checklists', () => {
  it('[REQ-video-004.S1] every built kind has a non-empty default checklist, so a plan without one can still pass its review', () => {
    const empty = BUILT_KINDS.filter((kind) => defaultChecklistForKind(kind).length === 0);
    // A kind with no checklist has nothing to tick and can never pass, so an output type that
    // leaves its checklist empty fails its episode at that kind's task.
    expect(empty, `kinds whose default checklist is empty: ${empty.join(', ')}`).toEqual([]);
  });

  it('[REQ-video-004.S1] the document default checklist names the informational disclaimer it must carry', () => {
    const checklist = defaultChecklistForKind('document');
    expect(checklist.length).toBeGreaterThan(0);
    // Every item is a real, checkable sentence rather than a placeholder.
    for (const item of checklist) {
      expect(item.trim().length).toBeGreaterThan(20);
    }
    expect(checklist.some((item) => /not financial advice/iu.test(item))).toBe(true);
    // An unknown kind stays empty: it is never built by the graph, so it has no checklist to run.
    expect(defaultChecklistForKind('fields')).toEqual([]);
  });
});
