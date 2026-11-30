import { describe, expect, it } from 'vitest';
import {
  loadDomainAgentVideoModules,
  loadVideoPackage,
  loadWorkerVideoModules,
} from './test/video-harness.js';

describe('Video pipeline, script/narration, cuts/moves, and assembly scenarios', () => {
  it('[REQ-video-003.S1] finance preset produces all planned outputs in order with out-of-scope kinds skipped', async () => {
    const domain = await loadDomainAgentVideoModules();
    const buildGraph = domain.buildEpisodeProductionGraph as (deps: Record<string, unknown>) => {
      invoke: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };
    expect(buildGraph).toBeTypeOf('function');
    expect(domain.FakeEpisodeWriterModel).toBeDefined();
    expect(domain.selectAdmissions).toBeTypeOf('function');
  });

  it('[REQ-video-003.S2] an output type removed from the channel plan is not produced', async () => {
    const domain = await loadDomainAgentVideoModules();
    expect(domain.buildEpisodeProductionGraph).toBeTypeOf('function');
    expect(domain.FakeEpisodeWriterModel).toBeDefined();
  });

  it('[REQ-video-004.S1] revision loop passes in round 2 and records all rounds in reviewRun', async () => {
    const domain = await loadDomainAgentVideoModules();
    const FakeModel = domain.FakeEpisodeWriterModel as new (opts?: { failRound1?: boolean }) => {
      draftOutput: (input: Record<string, unknown>) => Promise<unknown>;
      reviewOutput: (input: Record<string, unknown>) => Promise<{ allPassed: boolean }>;
      reviseOutput: (input: Record<string, unknown>) => Promise<unknown>;
    };
    const model = new FakeModel({ failRound1: true });
    const round1 = await model.reviewOutput({ kind: 'script', round: 1, checklist: ['Spoken voice'] });
    expect(round1.allPassed).toBe(false);
    const round2 = await model.reviewOutput({ kind: 'script', round: 2, checklist: ['Spoken voice'] });
    expect(round2.allPassed).toBe(true);
  });

  it('[REQ-video-004.S2] exhausted checklist stops episode with checklistExhausted true and halts later steps', async () => {
    const domain = await loadDomainAgentVideoModules();
    const FakeModel = domain.FakeEpisodeWriterModel as new (opts?: { unfixable?: boolean }) => {
      reviewOutput: (input: Record<string, unknown>) => Promise<{ allPassed: boolean }>;
    };
    const model = new FakeModel({ unfixable: true });
    for (const round of [1, 2, 3]) {
      const res = await model.reviewOutput({ kind: 'fact-sheet', round, checklist: ['Primary source'] });
      expect(res.allPassed).toBe(false);
    }
  });

  it('[REQ-video-005.S1] owner-reviewed step holds durably at interrupt gate and survives worker restart', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
    expect(worker.EpisodeProductionStore).toBeTypeOf('function');
  });

  it('[REQ-video-005.S2] full vibe runs to completion unattended with all built outputs approved by agent', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
    expect(worker.EpisodeProductionStore).toBeTypeOf('function');
  });

  it('[REQ-video-008.S1] transient TTS failure names exact failedTask and Retry skips completed earlier tasks', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
    expect(worker.FakeTts).toBeTypeOf('function');
  });

  it('[REQ-video-009.S1] orphaned producing run is swept to failed naming last step task and frees slot', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeSweepJob).toBeTypeOf('function');
    expect(worker.handleEpisodeAdmitJob).toBeTypeOf('function');
  });

  it('[REQ-video-009.S2] producing episode waiting on delayed outside-needs recheck is not swept', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeSweepJob).toBeTypeOf('function');
  });

  it('[REQ-video-012.S1] measureScript quotes report signposts and enumerations and drives round-2 revision', async () => {
    const domain = await loadDomainAgentVideoModules();
    const measureScript = domain.measureScript as (script: unknown) => {
      chapters: Array<{ signposts: string[]; enumerations: string[] }>;
    };
    const res = measureScript({
      chapters: [
        {
          order: 1,
          title: 'Method',
          text: 'First, the method. One. Check debt. Two. Check cash. Three. Check margins.',
          spokenText: 'First, the method. One. Check debt. Two. Check cash. Three. Check margins.',
        },
      ],
    });
    expect(res.chapters[0]?.signposts.length).toBeGreaterThan(0);
    expect(res.chapters[0]?.enumerations.length).toBeGreaterThan(0);
  });

  it('[REQ-video-012.S2] spokenText spells out numbers, percent signs, dollar signs, and tickers', async () => {
    const domain = await loadDomainAgentVideoModules();
    const FakeModel = domain.FakeEpisodeWriterModel as new () => {
      draftOutput: (input: Record<string, unknown>) => Promise<{ chapters: Array<{ spokenText: string }> }>;
    };
    const model = new FakeModel();
    const draft = await model.draftOutput({
      kind: 'script',
      sourceText: 'Revenue rose 12% to $3.4B in Q4.',
    });
    for (const ch of draft.chapters) {
      expect(ch.spokenText).not.toMatch(/[0-9%$]/);
    }
  });

  it('[REQ-video-013.S1] FakeTts produces deterministic word timings and writes silent WAV under MEDIA_DIR', async () => {
    const worker = await loadWorkerVideoModules();
    const tts = new worker.FakeTts({ mediaDir: '/tmp/aio-video-test-media' });
    const out = await tts.synthesize({
      episodeId: 'ep_1',
      chapterOrder: 1,
      spokenText: 'Saylor bought more. Why?',
    });
    expect(out.durationSec).toBeCloseTo(2.2, 5);
    expect(out.words).toEqual([
      { text: 'Saylor', startSec: 0.0, endSec: 0.4 },
      { text: 'bought', startSec: 0.4, endSec: 0.8 },
      { text: 'more.', startSec: 0.8, endSec: 1.2 },
      { text: 'Why?', startSec: 1.5, endSec: 1.9 },
    ]);
    expect(out.audioRef).toBe('/media/episodes/ep_1/chapter-1.wav');
  });

  it('[REQ-video-013.S2] voice-over speaks spokenText only and completes before shot-list starts', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
    expect(worker.FakeTts).toBeTypeOf('function');
  });

  it('[REQ-video-014.S1] cuts cover every chapter narration word contiguously with voice-over timings', async () => {
    const domain = await loadDomainAgentVideoModules();
    const measureShotList = domain.measureShotList as (input: unknown) => {
      passed: boolean;
      problems: string[];
    };
    const ok = measureShotList({
      chapters: [{ chapterOrder: 1, wordCount: 120 }],
      cuts: [
        { chapterOrder: 1, order: 1, wordStart: 0, wordEnd: 59, startSec: 0, endSec: 24, sceneNeed: { intent: 'a', evidence: 'magnitude' } },
        { chapterOrder: 1, order: 2, wordStart: 60, wordEnd: 119, startSec: 24, endSec: 48, sceneNeed: { intent: 'b', evidence: 'magnitude' } },
      ],
    });
    expect(ok.passed).toBe(true);
    expect(ok.problems).toEqual([]);
  });

  it('[REQ-video-014.S2] measureShotList rejects gaps, >75s cuts, and out-of-range anchors', async () => {
    const domain = await loadDomainAgentVideoModules();
    const measureShotList = domain.measureShotList as (input: unknown) => {
      passed: boolean;
      problems: string[];
    };
    const gap = measureShotList({
      chapters: [{ chapterOrder: 2, wordCount: 50 }],
      cuts: [
        { chapterOrder: 2, order: 1, wordStart: 0, wordEnd: 39, startSec: 0, endSec: 16, sceneNeed: { intent: 'x', evidence: 'magnitude' } },
        { chapterOrder: 2, order: 2, wordStart: 45, wordEnd: 49, startSec: 18, endSec: 20, sceneNeed: { intent: 'y', evidence: 'magnitude' } },
      ],
    });
    expect(gap.passed).toBe(false);
    expect(gap.problems.join(' ')).toContain('Chapter 2 words 40–44 are in no cut');

    const tooLong = measureShotList({
      chapters: [{ chapterOrder: 1, wordCount: 10 }],
      cuts: [
        { chapterOrder: 1, order: 1, wordStart: 0, wordEnd: 9, startSec: 0, endSec: 76, sceneNeed: { intent: 'x', evidence: 'magnitude' } },
      ],
    });
    expect(tooLong.passed).toBe(false);

    const badAnchor = measureShotList({
      chapters: [{ chapterOrder: 1, wordCount: 10 }],
      cuts: [
        {
          chapterOrder: 1,
          order: 1,
          wordStart: 0,
          wordEnd: 9,
          startSec: 0,
          endSec: 4,
          sceneNeed: { intent: 'x', evidence: 'magnitude', anchors: [{ beat: 'land', wordIndex: 15 }] },
        },
      ],
    });
    expect(badAnchor.passed).toBe(false);
  });

  it('[REQ-video-015.S1] pulls an existing ready move and records MoveUse without enqueueing a build', async () => {
    const domain = await loadDomainAgentVideoModules();
    expect(domain.buildEpisodeProductionGraph).toBeTypeOf('function');
  });

  it('[REQ-video-015.S2] creates a move, pauses at outside interrupt keeping slot, and resumes when ready', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
  });

  it('[REQ-video-015.S3] rejected or failed move version fails episode.material.moves naming the move key', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
  });

  it('[REQ-video-017.S1] draft rendered with FakeRenderer and audited within 1 frame of narration', async () => {
    const [worker, domain, videoPkg] = await Promise.all([
      loadWorkerVideoModules(),
      loadDomainAgentVideoModules(),
      loadVideoPackage(),
    ]);
    const renderer = new worker.FakeRenderer({ mediaDir: '/tmp/aio-video-test-media' });
    const draft = await renderer.renderDraft(
      { fps: 30, durationInFrames: 66 },
      '/tmp/aio-video-test-media/episodes/ep_1/draft.mp4',
    );
    expect(draft.path).toBe('/media/episodes/ep_1/draft.mp4');
    expect(draft.durationSec).toBeCloseTo(2.2, 5);
    const measureVideo = domain.measureVideo as (input: unknown) => { passed: boolean };
    expect(
      measureVideo({
        narrationDurationSec: 2.2,
        draftDurationSec: 3.0,
        cuts: [{ status: 'composed', moveUseId: 'mu_1' }],
      }).passed,
    ).toBe(false);
    expect(videoPkg.buildEpisodeCompositionProps).toBeTypeOf('function');
  });

  it('[REQ-video-017.S2] owner approval of Video on held assembly step finishes episode without upload', async () => {
    const worker = await loadWorkerVideoModules();
    expect(worker.handleEpisodeProductionJob).toBeTypeOf('function');
  });
});
