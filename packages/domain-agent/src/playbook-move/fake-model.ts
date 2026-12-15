import type { ChecklistItemResult } from '../series-plan/ports.js';
import type {
  MoveBuilderModelPort,
  MoveDraftInput,
  MoveMaterialKind,
  MoveReviewInput,
  MoveReviseInput,
  MoveSampleData,
  MoveSlotDef,
  MoveSpecData,
  MoveVersionDraft,
  PlaybookMoveTaskName,
} from './ports.js';

export interface FakeMoveBuilderModelOptions {
  failRound1?: boolean;
  alwaysFailChecklist?: boolean;
  failTaskOnce?: PlaybookMoveTaskName;
  failErrorMessage?: string;
}

const SAMPLE_TEXT_BY_MATERIAL: Record<MoveMaterialKind, string> = {
  figure: '$4.2B',
  phrase: 'Core metric highlight',
  headline: 'Quarterly margin expansion accelerates',
  'filing-excerpt': 'Operating income rose as recurring revenue expanded across regions.',
  series: 'Q1: 12 | Q2: 18 | Q3: 26',
};

function fitToMaxChars(text: string, maxChars: number | null): string {
  if (maxChars === null || text.length <= maxChars) {
    return text;
  }
  return text.slice(0, Math.max(1, maxChars));
}

function buildValidSample(spec: MoveSpecData): MoveSampleData {
  const narrationText = 'The primary evidence lands cleanly as the key figure appears on the page.';
  const words = narrationText.split(/\s+/);
  const variant = spec.variants[0] ?? 'default';

  const fills = spec.slots.map((slot: MoveSlotDef) => ({
    slot: slot.name,
    kind: slot.material,
    text: fitToMaxChars(SAMPLE_TEXT_BY_MATERIAL[slot.material], slot.maxChars),
    refs: ['S1'],
  }));

  const anchors = spec.beats
    .filter((beat) => beat.anchor !== 'none')
    .map((beat, idx) => ({
      beat: beat.name,
      wordIndex: Math.min(idx * 2 + 2, words.length - 1),
    }));

  return {
    narrationText,
    variant,
    fills,
    anchors,
  };
}

function sanitizeSpec(spec: MoveSpecData): MoveSpecData {
  const cleanIntent =
    spec.intent.replace(/\d+/g, '').replace(/\s+/g, ' ').trim() ||
    'Present one visual beat clearly on screen.';
  const variants = spec.variants.length > 0 ? [...spec.variants] : ['default'];
  const beats =
    spec.beats.length > 0
      ? spec.beats.map((b) => ({
          ...b,
          holdSec: b.holdSec > 0 ? b.holdSec : 1.5,
        }))
      : [
          {
            name: 'land',
            anchor: 'subject-word' as const,
            timing: 'moderate' as const,
            holdSec: 1.5,
          },
        ];
  const evidenceTypes =
    spec.evidenceTypes.length > 0 ? [...spec.evidenceTypes] : ['context' as const];

  return {
    intent: cleanIntent,
    evidenceTypes,
    useWhen: spec.useWhen.trim() || 'When one clear visual beat supports the narration.',
    avoidWhen: spec.avoidWhen.trim() || 'When multiple unrelated visuals compete on screen.',
    carries: spec.carries,
    family: spec.family,
    slots: spec.slots.map((s) => ({ ...s })),
    variants,
    beats,
  };
}

export class FakeMoveBuilderModel implements MoveBuilderModelPort {
  public draftCalls = 0;
  public reviewCalls = 0;
  public reviseCalls = 0;
  private transientThrown = false;

  constructor(private readonly options: FakeMoveBuilderModelOptions = {}) {}

  private maybeThrowTransient(task: PlaybookMoveTaskName): void {
    if (this.options.failTaskOnce === task && !this.transientThrown) {
      this.transientThrown = true;
      throw new Error(this.options.failErrorMessage ?? `Transient failure in ${task}`);
    }
  }

  async draftMove(input: MoveDraftInput): Promise<MoveVersionDraft> {
    this.draftCalls += 1;
    this.maybeThrowTransient('playbook.move.draft');

    const base = sanitizeSpec(input.initialSpec);
    const useWhen = input.ownerNotes ? `${base.useWhen} (Refined per owner note.)` : base.useWhen;

    const spec: MoveSpecData = {
      ...base,
      useWhen,
    };

    return {
      ...spec,
      sample: buildValidSample(spec),
    };
  }

  async reviewMove(input: MoveReviewInput): Promise<ChecklistItemResult[]> {
    this.reviewCalls += 1;
    this.maybeThrowTransient('playbook.move.review');

    const shouldFailAlways = this.options.alwaysFailChecklist === true;
    const shouldFailRound1 = this.options.failRound1 === true && input.round === 1;
    const hasMeasureProblems = input.measureProblems.length > 0;

    return input.checklist.map((criterion, index) => {
      if (shouldFailAlways && index === 0) {
        return {
          criterion,
          passed: false,
          note: `Round ${input.round}: criterion did not satisfy checklist gate.`,
        };
      }
      if (shouldFailRound1 && index === 0) {
        return {
          criterion,
          passed: false,
          note: 'Round 1: tighten guidance and beat alignment in revision.',
        };
      }
      if (hasMeasureProblems && index === input.checklist.length - 1) {
        return {
          criterion,
          passed: false,
          note: input.measureProblems.join('; '),
        };
      }
      return {
        criterion,
        passed: true,
        note: 'Verified.',
      };
    });
  }

  async reviseMove(input: MoveReviseInput): Promise<MoveVersionDraft> {
    this.reviseCalls += 1;
    this.maybeThrowTransient('playbook.move.revise');

    const spec = sanitizeSpec(input.draft);
    return {
      ...spec,
      sample: buildValidSample(spec),
    };
  }
}
