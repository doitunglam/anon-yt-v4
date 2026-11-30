import type { OutputKindId } from '@aio/contract';
import {
  defaultChecklistForKind,
  FACT_SHEET_DEFAULT_CHECKLIST,
  SCRIPT_DEFAULT_CHECKLIST,
} from './checklists.js';
import { measureScript } from './measures.js';
import type {
  ChecklistItemResult,
  Chapter,
  DraftOutputInput,
  EpisodeWriterModelPort,
  ReviewOutcome,
} from './ports.js';

/** Tiny deterministic spoken-text spelling (REQ-video-012 M2 / N2). */
const DIGIT_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
];

const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const TEENS = [
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];

function spellNumber(value: number): string {
  if (value < 10) return DIGIT_WORDS[value]!;
  if (value < 20) return TEENS[value - 10]!;
  if (value < 100) {
    const tens = Math.floor(value / 10);
    const rest = value % 10;
    return rest === 0 ? TENS[tens]! : `${TENS[tens]} ${DIGIT_WORDS[rest]}`;
  }
  if (value < 1000) {
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    return rest === 0
      ? `${DIGIT_WORDS[hundreds]} hundred`
      : `${DIGIT_WORDS[hundreds]} hundred ${spellNumber(rest)}`;
  }
  const thousands = Math.floor(value / 1000);
  const rest = value % 1000;
  return rest === 0
    ? `${spellNumber(thousands)} thousand`
    : `${spellNumber(thousands)} thousand ${spellNumber(rest)}`;
}

/** Spells out digits, `%`, `$`, tickers, and acronyms without changing meaning. */
export function spellOutForSpeech(text: string): string {
  let spoken = text;
  // Money: `$3.4B` -> `three point four billion dollars`.
  spoken = spoken.replace(/\$(\d+(?:\.\d+)?)\s*([BMK])?\b/g, (_m, num: string, suffix?: string) => {
    const scale = suffix === 'B' ? 'billion' : suffix === 'M' ? 'million' : suffix === 'K' ? 'thousand' : '';
    const value = num.includes('.')
      ? num
          .split('.')
          .map((part) => spellNumber(Number.parseInt(part, 10)) || 'zero')
          .join(' point ')
      : spellNumber(Number.parseInt(num, 10));
    return [value, scale, 'dollars'].filter(Boolean).join(' ');
  });
  // Percent: `12%` -> `twelve percent`.
  spoken = spoken.replace(/(\d+(?:\.\d+)?)\s*%/g, (_m, num: string) => {
    const value = num.includes('.')
      ? num
          .split('.')
          .map((part) => spellNumber(Number.parseInt(part, 10)) || 'zero')
          .join(' point ')
      : spellNumber(Number.parseInt(num, 10));
    return `${value} percent`;
  });
  // Remaining decimal / integer digits.
  spoken = spoken.replace(/\d+(?:\.\d+)?/g, (num) => {
    if (num.includes('.')) {
      const [whole, fraction] = num.split('.');
      return [spellNumber(Number.parseInt(whole!, 10)), 'point', [...fraction!].map((d) => DIGIT_WORDS[Number(d)]).join(' ')]
        .filter(Boolean)
        .join(' ');
    }
    return spellNumber(Number.parseInt(num, 10));
  });
  // Tickers / acronyms in capitals: `Q4` -> `fourth quarter` and `BTC` -> `B T C`.
  spoken = spoken.replace(/\bQ(\d)\b/g, (_m, d: string) => {
    const ordinals = ['', 'first', 'second', 'third', 'fourth', 'fifth'];
    return `${ordinals[Number(d)] ?? spellNumber(Number(d))} quarter`;
  });
  spoken = spoken.replace(/\b[A-Z]{2,5}\b/g, (acronym) => [...acronym].join(' '));
  // Sanitize any surviving raw digits / symbols.
  return spoken.replace(/[0-9%$]/g, '');
}

export interface FakeEpisodeWriterModelOptions {
  /** Leaves one checklist item unticked in round 1 and fixes it in round 2. */
  failRound1?: boolean;
  /** Never ticks one item (checklist-exhausted failure). */
  unfixable?: boolean;
}

/**
 * Deterministic `EpisodeWriterModelPort` (design.md → Worker). Round 1 leaves a gap then passes,
 * like Stage 2; directives force a transient failure or an unfixable checklist item.
 */
export class FakeEpisodeWriterModel implements EpisodeWriterModelPort {
  constructor(private readonly options: FakeEpisodeWriterModelOptions = {}) {}

  async draftOutput(input: DraftOutputInput): Promise<Record<string, unknown>> {
    switch (input.kind) {
      case 'script':
        return this.draftScript(input);
      case 'fact-sheet':
        return this.draftFactSheet(input);
      case 'voice-over':
        return { chapters: [] };
      case 'shot-list':
        return { cutIds: [] };
      case 'document':
        return {
          text: `This episode is for information only and is not financial advice. ${input.brief}`.trim(),
        };
      case 'moves':
        return { cuts: [] };
      case 'cut-renders':
        return { cuts: [] };
      case 'video':
        return {
          draft: { path: '', durationSec: 0, renderedAt: new Date(0).toISOString() },
        };
      default:
        return {};
    }
  }

  private draftScript(input: DraftOutputInput): { chapters: Chapter[] } {
    const sourceText = input.sourceText ?? '';
    const idea = input.episodeIdea ?? { title: '', question: '', pitch: '' };
    const sentences = sourceText
      .split(/(?<=[.!?])\s+/u)
      .map((s) => s.trim())
      .filter(Boolean);
    const first = sentences[0] ?? `Why does ${idea.question}`;
    const second = sentences[1] ?? idea.pitch;
    const third = sentences[2] ?? '';

    const chapters: Chapter[] = [
      {
        order: 1,
        title: 'The question',
        text: `First, the question. ${first} ${second}`.trim(),
        spokenText: '',
      },
      {
        order: 2,
        title: 'What it means',
        text: `Here is the mechanism. ${second} ${third} In short, that is the point.`.trim(),
        spokenText: '',
      },
    ];

    const needsRevision = this.options.failRound1 === true && input.round === 1;
    return {
      chapters: chapters.map((chapter) => ({
        ...chapter,
        // Round 1 leaves a raw "One. Two. Three." enumeration in the spoken text so the
        // spoken-voice item fails; round 2 spells everything out.
        spokenText: needsRevision
          ? `${chapter.text} One. Two. Three.`
          : spellOutForSpeech(chapter.text),
      })),
    };
  }

  private draftFactSheet(input: DraftOutputInput): Record<string, unknown> {
    return {
      focalPoint: input.episodeIdea.question,
      facts: [
        { claim: input.episodeIdea.pitch, source: 'Primary filing' },
        { claim: input.sourceText ?? 'A verified figure', source: 'Company report' },
      ],
    };
  }

  async reviewOutput(input: {
    kind: OutputKindId;
    round: number;
    checklist: string[];
    content: Record<string, unknown>;
    measures?: Record<string, unknown>;
  }): Promise<ReviewOutcome> {
    const checklist =
      input.checklist.length > 0 ? input.checklist : defaultChecklistForKind(input.kind);

    if (this.options.unfixable) {
      const checks = checklist.map((criterion) => ({
        criterion,
        passed: false,
        note: 'Never fixed across rounds',
      }));
      return { allPassed: false, checks };
    }

    const checks: ChecklistItemResult[] = checklist.map((criterion) => {
      const isSpokenVoice = /spoken.?voice|spoken text/i.test(criterion);
      const roundOneGap =
        input.round === 1 && this.options.failRound1 === true && input.kind !== 'video';

      if (isSpokenVoice && input.kind === 'script') {
        const raw = spokenHasRawSymbols(input.content);
        const signposts = hasSignposts(input.content);
        return {
          criterion,
          passed: !roundOneGap && !raw && !signposts,
          note:
            roundOneGap || raw || signposts
              ? 'Report signposts or enumerations were not quoted, or spoken text kept raw digits'
              : 'Quoted and spelled out',
        };
      }
      return {
        criterion,
        passed: !roundOneGap,
        note: roundOneGap ? 'Round 1 gap' : 'Passed',
      };
    });

    return { allPassed: checks.length > 0 && checks.every((c) => c.passed), checks };
  }

  async reviseOutput(input: {
    kind: OutputKindId;
    round: number;
    checklist: string[];
    content: Record<string, unknown>;
    failedChecks: ChecklistItemResult[];
    measures?: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    if (input.kind === 'script') {
      const content = input.content as { chapters?: Chapter[] };
      const chapters = (content.chapters ?? []).map((chapter) => ({
        ...chapter,
        spokenText: spellOutForSpeech(chapter.text),
      }));
      return { chapters };
    }
    return input.content;
  }
}

function spokenHasRawSymbols(content: Record<string, unknown> | undefined): boolean {
  const chapters = (content as { chapters?: Chapter[] } | undefined)?.chapters ?? [];
  return chapters.some((chapter) => /[0-9%$]/u.test(chapter.spokenText ?? ''));
}

function hasSignposts(content: Record<string, unknown> | undefined): boolean {
  const chapters = (content as { chapters?: Chapter[] } | undefined)?.chapters ?? [];
  return chapters.some((chapter) => /\bone\b.*\btwo\b.*\bthree\b/iu.test(chapter.spokenText ?? ''));
}

export { FACT_SHEET_DEFAULT_CHECKLIST, SCRIPT_DEFAULT_CHECKLIST };
