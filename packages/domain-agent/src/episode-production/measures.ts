import type { Chapter, CutDraft, Narration } from './ports.js';

/**
 * Per-chapter voice measures (REQ-video-012 M1, design.md → [DES-voice-measures]). Every field
 * feeds the review loop; nothing here reads a model or a database.
 */
export interface ChapterMeasure {
  order: number;
  wordCount: number;
  numbersSaid: number;
  numbersPerMinute: number;
  repeatedNumbers: string[];
  datesSaid: number;
  meanSentenceLength: number;
  sentenceLengthSpread: number;
  contractionsPerHundred: number;
  youPerHundred: number;
  signposts: string[];
  enumerations: string[];
  firstSentence: string;
  lastSentence: string;
}

export interface ScriptMeasure {
  chapters: ChapterMeasure[];
}

const WORDS_PER_MINUTE = 150;

const NUMBER_WORDS =
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|percent|dollars?)\b/gi;

const DATE_WORDS =
  /\b(?:nineteen|twenty|eighteen|seventeen)\s+(?:hundred|oh|o)?\s*\S+|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/gi;

const CONTRACTION = /\b\w+(?:'(?:s|t|re|ve|ll|d|m)|n't)\b/gi;

const SIGNPOSTS = [
  'first',
  'second',
  'third',
  'next',
  'then',
  'finally',
  'to begin',
  'let us start',
  'let me start',
  'here is',
  'the key',
  'the point',
  'in short',
  'in other words',
  'in summary',
  'on the other hand',
];

const NUMBER_ORDINALS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** Splits text into sentences exactly as the contract's `countSentences` helper does. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function countWords(text: string): number {
  return text.split(/\s+/u).filter((w) => w.length > 0).length;
}

function quotedSignposts(spokenText: string): string[] {
  const lower = spokenText.toLowerCase();
  const found: string[] = [];
  for (const signpost of SIGNPOSTS) {
    const index = lower.indexOf(signpost);
    if (index === -1) continue;
    const start = Math.max(0, lower.lastIndexOf('.', index) + 1);
    const nextStop = lower.indexOf('.', index);
    const end = nextStop === -1 ? lower.length : nextStop + 1;
    found.push(spokenText.slice(start, end).trim());
  }
  return [...new Set(found)];
}

function quotedEnumerations(spokenText: string): string[] {
  const sentences = splitSentences(spokenText);
  const ordinalSentences = sentences.filter((sentence) => {
    const firstWord =
      sentence
        .replace(/^[^A-Za-z]+/u, '')
        .split(/\s+/u)[0]
        ?.toLowerCase() ?? '';
    return NUMBER_ORDINALS.includes(firstWord.replace(/[.,!?]+$/u, ''));
  });
  return ordinalSentences.length >= 2 ? [ordinalSentences.join(' ')] : [];
}

/** `measureScript` — pure voice measures per chapter (REQ-video-012). */
export function measureScript(script: { chapters: Chapter[] }): ScriptMeasure {
  const seenNumbers = new Set<string>();
  const chapters: ChapterMeasure[] = script.chapters.map((chapter) => {
    const spoken = chapter.spokenText.length > 0 ? chapter.spokenText : chapter.text;
    const wordCount = countWords(spoken);
    const minutes = wordCount > 0 ? wordCount / WORDS_PER_MINUTE : 0;

    const numbers = [...spoken.matchAll(NUMBER_WORDS)].map((m) => m[0].toLowerCase());
    const repeated = [...new Set(numbers.filter((n) => seenNumbers.has(n)))];
    for (const n of numbers) seenNumbers.add(n);

    const sentences = splitSentences(spoken);
    const lengths = sentences.map(countWords);
    const mean = lengths.length > 0 ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
    const spread =
      lengths.length > 0
        ? Math.sqrt(lengths.reduce((sum, len) => sum + (len - mean) ** 2, 0) / lengths.length)
        : 0;

    const contractionMatches = [...spoken.matchAll(CONTRACTION)];
    const youMatches = [...spoken.matchAll(/\byou\b/gi)];

    return {
      order: chapter.order,
      wordCount,
      numbersSaid: numbers.length,
      numbersPerMinute: minutes > 0 ? Math.round((numbers.length / minutes) * 100) / 100 : 0,
      repeatedNumbers: repeated,
      datesSaid: [...spoken.matchAll(DATE_WORDS)].length,
      meanSentenceLength: Math.round(mean * 100) / 100,
      sentenceLengthSpread: Math.round(spread * 100) / 100,
      contractionsPerHundred:
        wordCount > 0 ? Math.round((contractionMatches.length / wordCount) * 10_000) / 100 : 0,
      youPerHundred: wordCount > 0 ? Math.round((youMatches.length / wordCount) * 10_000) / 100 : 0,
      signposts: quotedSignposts(spoken),
      enumerations: quotedEnumerations(spoken),
      firstSentence: sentences[0] ?? '',
      lastSentence: sentences[sentences.length - 1] ?? '',
    };
  });

  return { chapters };
}

export interface ShotListMeasure {
  passed: boolean;
  problems: string[];
}

export const MAX_CUT_SEC = 75;

/**
 * `measureShotList` — cuts cover every narrated word index of each chapter contiguously, each cut
 * lasts at most 75 s, and anchors lie inside their cut (REQ-video-014 M2).
 */
export function measureShotList(input: {
  chapters: Array<{ chapterOrder: number; wordCount: number }>;
  cuts: CutDraft[];
}): ShotListMeasure {
  const problems: string[] = [];
  const validEvidence = new Set([
    'source-proof',
    'mechanism',
    'magnitude',
    'consequence',
    'context',
  ]);

  for (const chapter of input.chapters) {
    const cuts = input.cuts
      .filter((c) => c.chapterOrder === chapter.chapterOrder)
      .sort((a, b) => a.order - b.order);
    let cursor = 0;
    for (const cut of cuts) {
      if (cut.wordStart > cursor) {
        problems.push(
          `Chapter ${chapter.chapterOrder} words ${cursor}–${cut.wordStart - 1} are in no cut`,
        );
      } else if (cut.wordStart < cursor) {
        problems.push(
          `Chapter ${chapter.chapterOrder} words ${cut.wordStart}–${cursor - 1} are in two cuts`,
        );
      }
      cursor = Math.max(cursor, cut.wordEnd + 1);
    }
    if (cursor < chapter.wordCount) {
      problems.push(
        `Chapter ${chapter.chapterOrder} words ${cursor}–${chapter.wordCount - 1} are in no cut`,
      );
    }
    if (cursor > chapter.wordCount) {
      problems.push(
        `Chapter ${chapter.chapterOrder} cuts end at word ${cursor - 1}, past the last word ${
          chapter.wordCount - 1
        }`,
      );
    }
  }

  for (const cut of input.cuts) {
    if (cut.endSec - cut.startSec > MAX_CUT_SEC) {
      problems.push(
        `Chapter ${cut.chapterOrder} cut ${cut.order} lasts ${(cut.endSec - cut.startSec).toFixed(
          1,
        )} s (max ${MAX_CUT_SEC} s)`,
      );
    }
    if (!cut.sceneNeed?.intent?.trim()) {
      problems.push(`Chapter ${cut.chapterOrder} cut ${cut.order} has no sceneNeed.intent`);
    }
    if (!validEvidence.has(cut.sceneNeed?.evidence)) {
      problems.push(`Chapter ${cut.chapterOrder} cut ${cut.order} has an invalid evidence type`);
    }
    for (const anchor of cut.sceneNeed?.anchors ?? []) {
      if (anchor.wordIndex < cut.wordStart || anchor.wordIndex > cut.wordEnd) {
        problems.push(
          `Chapter ${cut.chapterOrder} cut ${cut.order} anchor "${anchor.beat}" at word ${anchor.wordIndex} lies outside ${cut.wordStart}–${cut.wordEnd}`,
        );
      }
    }
  }

  return { passed: problems.length === 0, problems };
}

export interface CutRendersMeasure {
  passed: boolean;
  problems: string[];
}

/**
 * `measureCutRenders` — every rendered cut starts where the previous ended, has a positive
 * duration, and carries a MoveUse; never passes gaps, overlaps, or missing MoveUses
 * (REQ-video-016 N1).
 */
export function measureCutRenders(input: {
  renders: Array<{ cutId: string; startFrame: number; durationFrames: number }>;
  cuts: Array<{ id: string; moveUseId: string | null; status: string }>;
}): CutRendersMeasure {
  const problems: string[] = [];
  const byId = new Map(input.cuts.map((c) => [c.id, c]));
  let cursor = 0;
  for (const render of input.renders) {
    if (render.startFrame !== cursor) {
      problems.push(
        render.startFrame > cursor
          ? `Cut ${render.cutId} leaves a gap of ${render.startFrame - cursor} frames`
          : `Cut ${render.cutId} overlaps by ${cursor - render.startFrame} frames`,
      );
    }
    if (render.durationFrames <= 0) {
      problems.push(`Cut ${render.cutId} has no duration`);
    }
    const cut = byId.get(render.cutId);
    if (!cut) {
      problems.push(`Cut ${render.cutId} is not in the shot list`);
    } else if (!cut.moveUseId || cut.status !== 'composed') {
      problems.push(`Cut ${render.cutId} has no MoveUse`);
    }
    cursor = render.startFrame + render.durationFrames;
  }
  return { passed: problems.length === 0, problems };
}

export interface VideoMeasure {
  passed: boolean;
  problems: string[];
}

/**
 * `measureVideo` — the rendered draft is within one frame (`1/30 s`) of the narration total and
 * every cut is composed (REQ-video-017 N1).
 */
export function measureVideo(input: {
  narrationDurationSec: number;
  draftDurationSec: number;
  cuts: Array<{ status: string; moveUseId?: string | null }>;
}): VideoMeasure {
  const problems: string[] = [];
  const oneFrame = 1 / 30;
  if (Math.abs(input.draftDurationSec - input.narrationDurationSec) > oneFrame) {
    problems.push(
      `Draft lasts ${input.draftDurationSec.toFixed(2)} s but narration lasts ${input.narrationDurationSec.toFixed(2)} s`,
    );
  }
  for (const cut of input.cuts) {
    if (cut.status !== 'composed' || !cut.moveUseId) {
      problems.push('A cut is not composed');
    }
  }
  return { passed: problems.length === 0, problems };
}

/** Total narration duration of every chapter's timings. */
export function narrationDurationSec(narration: Narration[]): number {
  let total = 0;
  for (const chapter of narration) {
    total = Math.max(total, chapter.durationSec);
  }
  return Math.round(total * 1000) / 1000;
}
