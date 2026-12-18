import type { APIRequestContext } from '@playwright/test';
import pg from 'pg';
import type { ColorScheme, ContextProfile, ContextSpec, InputMode } from './contexts.js';
import { VIEWPORTS } from './contexts.js';
import {
  apiUrl,
  patchEpisode,
  seedApprovedSeries,
  seedCuts,
  seedOutput,
  seedReadyMove,
  seedRun,
  seedStepStates,
  setCap,
  READY_MOVE_VERSION_ID,
  type EpisodeStatus,
  type OutputTypeView,
  type SeededEpisode,
  type SeededSeries,
} from './video.js';
import { e2eSlot } from './stack.js';

/**
 * Shared Playwright data-profile fixtures and pairwise context table for the Video UI oracle
 * suite (`specs/changes/video/test-list.md`).
 *
 * Seeds real channels, series, episodes, steps, outputs, cuts, and runs against the slot API and
 * throwaway Postgres DB without mocking browser writes.
 */

export type VideoDataProfile = 'nominal' | 'boundary' | 'stress';

/** Exact 120-char episode title (`test-list.md` EP/BVA & stress profile). */
export const STRESS_EPISODE_TITLE =
  'Quarterly Revenue Inflection Callout With Multi-Beat Document Anchor And Extended Typography Boundary Label For Studio Desk';

/** 96-char unbroken URL token to stress `FadeClamp`, reflow, and row truncation. */
export const STRESS_UNBROKEN_URL =
  'https://filings.example.com/archive/quarterly-debt-footnote-unbroken-reference-alpha-beta-gamma';

/** Unbroken token for horizontal overflow and truncation checks. */
export const STRESS_LONG_TOKEN =
  'UnbrokenEpisodeTokenAlphaBetaGammaDeltaEpsilonZetaEtaThetaIotaKappaLambdaMuNuXiOmicronPiRhoSigmaTau';

/** 400-char question containing the 96-char unbroken URL. */
export const STRESS_QUESTION =
  `How do operating lease footnotes distort reported leverage ratios across retail issuers when compared against ${STRESS_UNBROKEN_URL} and historical balance-sheet schedules across multiple fiscal quarters without inflating EBITDA multiples? `
    .repeat(2)
    .slice(0, 400);

/**
 * ~400-char pitch (392) containing the 96-char unbroken URL, two full sentences: it ends on a
 * sentence, so a reviewer never mistakes its last word for a clipped line.
 */
export const STRESS_PITCH = `Walk through a real Form 10-K lease footnote line by line, reconcile discounted commitments against ${STRESS_UNBROKEN_URL}, and show viewers why headline debt-to-equity understates economic leverage across retail and aviation peers. Close on one chart that puts every peer's lease commitments back on the balance sheet.`;

/** Exact 120-char output name for stress output rows. */
export const STRESS_OUTPUT_NAME =
  'Primary Filing Debt Footnote Reconciliation Brief With Multi-Source Verification And Studio Desk Checkpoints For Assembly';

/** 300-char cut narration for stress `Cuts` row expansion. */
export const STRESS_NARRATION =
  `Operating lease liabilities jumped forty-two percent year over year per Form 10-K Item 8, yet headline debt barely moved because the footnote commitments sat off the main balance sheet until ${STRESS_UNBROKEN_URL} forced full capitalization across every retail segment.`.slice(
    0,
    300,
  );

export interface VideoSeedResult {
  profile: VideoDataProfile;
  series: SeededSeries;
  channelId: string;
  seriesId: string;
  episodeId: string;
  episodesByStatus: Partial<Record<EpisodeStatus, string>>;
  runIds: string[];
}

const ALL_VIEWPORTS = [
  VIEWPORTS.mobile320,
  VIEWPORTS.mobile375,
  VIEWPORTS.tablet768,
  VIEWPORTS.desktop1440,
] as const;
const ALL_SCHEMES: readonly ColorScheme[] = ['light', 'dark'];
const ALL_INPUTS: readonly InputMode[] = ['mouse', 'keyboard', 'touch'];
const ALL_PROFILES: readonly ContextProfile[] = ['nominal', 'stress'];

/** Full 48-row pairwise context table (`CTX-01`..`CTX-48` in `specs/changes/video/test-list.md`). */
export const VIDEO_PAIRWISE_CONTEXTS: readonly ContextSpec[] = ALL_VIEWPORTS.flatMap((viewport) =>
  ALL_SCHEMES.flatMap((colorScheme) =>
    ALL_INPUTS.flatMap((input) =>
      ALL_PROFILES.map((profile) => ({
        id: '',
        viewport,
        colorScheme,
        input,
        profile,
      })),
    ),
  ),
).map((entry, idx) => ({
  ...entry,
  id: `CTX-${String(idx + 1).padStart(2, '0')}`,
}));

function mustEp(episodes: SeededEpisode[], idx: number): SeededEpisode {
  const ep = episodes[idx];
  if (!ep) throw new Error(`Expected seeded episode at index ${idx}`);
  return ep;
}

function findVideoOutputType(outputTypes: OutputTypeView[]): OutputTypeView {
  const found = outputTypes.find((t) => t.kind === 'video') ?? outputTypes[0];
  if (!found) throw new Error('Expected at least one output type on Finance channel');
  return found;
}

/**
 * Makes an episode's composition readable (`episodes.composition` is non-null only once
 * `cut-renders` holds rendered cuts): the composed cuts take the ready move's version and an
 * agent-approved `cut-renders` output lists their frames, as `episode.material.renders` would.
 */
export async function seedEpisodeComposition(
  episodeId: string,
  outputTypes: OutputTypeView[],
  cuts: ReadonlyArray<{ id: string; startSec: number; endSec: number }>,
): Promise<void> {
  const rendersType = outputTypes.find((type) => type.kind === 'cut-renders');
  if (!rendersType) throw new Error('Expected a cut-renders output type on the Finance channel');
  const client = new pg.Client({ connectionString: e2eSlot().databaseUrl });
  await client.connect();
  try {
    await client.query(`UPDATE cuts SET move_version_id = $1 WHERE id = ANY($2::text[])`, [
      READY_MOVE_VERSION_ID,
      cuts.map((cut) => cut.id),
    ]);
  } finally {
    await client.end();
  }
  const fps = 30;
  await seedOutput(episodeId, {
    id: `out_${episodeId}_cut_renders`,
    outputTypeId: rendersType.id,
    step: 'material',
    kind: 'cut-renders',
    name: rendersType.name,
    approver: 'agent',
    status: 'approved',
    approvedBy: 'agent',
    content: {
      cuts: cuts.map((cut) => ({
        cutId: cut.id,
        startFrame: Math.round(cut.startSec * fps),
        durationFrames: Math.max(1, Math.round((cut.endSec - cut.startSec) * fps)),
      })),
    },
  });
}

async function seedEpisodeFieldDefinitions(
  request: APIRequestContext,
  channelId: string,
  count: number,
): Promise<void> {
  const channelRes = await request.get(`${apiUrl()}/channels/${channelId}`);
  if (!channelRes.ok()) {
    throw new Error(`GET /channels/${channelId} failed: ${channelRes.status()}`);
  }
  const channel = (await channelRes.json()) as {
    fieldDefinitions?: unknown[];
    outputPlan?: { types?: Array<{ id: string }> };
  };
  const firstOutputTypeId = channel.outputPlan?.types?.[0]?.id ?? 'ot_script';
  const defs = [
    {
      key: 'hook_angle',
      label: 'Hook Angle',
      level: 'episode',
      kind: 'lines',
      filledBy: 'ai',
      instruction: 'Opening hook framing.',
      givenTo: [firstOutputTypeId],
      removed: false,
    },
    {
      key: 'key_tickers',
      label: 'Key Tickers',
      level: 'episode',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Primary tickers covered.',
      givenTo: [firstOutputTypeId],
      removed: false,
    },
    {
      key: 'primary_filing',
      label: 'Primary Filing',
      level: 'episode',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Primary SEC filing URL.',
      givenTo: [firstOutputTypeId],
      removed: false,
    },
    {
      key: 'audience_frame',
      label: 'Audience Frame',
      level: 'episode',
      kind: 'lines',
      filledBy: 'ai',
      instruction: 'Target viewer takeaway.',
      givenTo: [firstOutputTypeId],
      removed: false,
    },
    {
      key: 'compliance_note',
      label: 'Compliance Note',
      level: 'episode',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Required disclosure reminder.',
      givenTo: [firstOutputTypeId],
      removed: false,
    },
  ].slice(0, count);

  if (defs.length === 0) return;

  const existingEpisodeDefs = (
    (channel.fieldDefinitions ?? []) as Array<{ level?: string }>
  ).filter((d) => d.level === 'episode');
  const res = await request.put(`${apiUrl()}/channels/${channelId}/fields/episode`, {
    data: {
      channelId,
      level: 'episode',
      definitions: defs,
      baseDefinitions: existingEpisodeDefs,
    },
  });
  if (!res.ok()) {
    throw new Error(`PUT /channels/${channelId}/field-definitions failed: ${res.status()}`);
  }

  // Agent-filled episode fields need a Fields output after Topic, or the plan validation refuses
  // the channel (`MISSING_FIELDS_OUTPUT`) and every page shows the "plan is not ready" alert. The
  // profile is a ready channel, so its plan carries that output (inserted after the Topic types).
  if (!defs.some((def) => def.filledBy === 'ai')) return;
  const planRes = await request.get(`${apiUrl()}/channels/${channelId}`);
  if (!planRes.ok()) throw new Error(`GET /channels/${channelId} failed: ${planRes.status()}`);
  const current = (await planRes.json()) as {
    outputPlan: { types: Array<{ kind: string; step: string }>; salvage: 'ai' | 'manual' };
  };
  if (current.outputPlan.types.some((type) => type.kind === 'fields' && type.step !== 'topic')) {
    return;
  }
  const afterTopic = current.outputPlan.types.filter((type) => type.step === 'topic').length;
  const types = [...current.outputPlan.types];
  types.splice(afterTopic, 0, {
    id: 'ot_episode_fields',
    name: 'Episode fields',
    kind: 'fields',
    step: 'investigation',
    brief: 'Fill the episode fields the agent owns.',
    checklist: [],
    approver: 'agent',
  } as (typeof types)[number]);
  const planPut = await request.put(`${apiUrl()}/channels/${channelId}/output-plan`, {
    data: { channelId, types, salvage: current.outputPlan.salvage, basePlan: current.outputPlan },
  });
  if (!planPut.ok()) {
    throw new Error(
      `PUT /channels/${channelId}/output-plan failed: ${planPut.status()} ${await planPut.text()}`,
    );
  }
}

/**
 * Seeds a complete Video profile (`nominal`, `boundary`, or `stress`) in the slot database.
 */
export async function seedVideoProfile(
  request: APIRequestContext,
  profile: VideoDataProfile,
  options: { namePrefix?: string } = {},
): Promise<VideoSeedResult> {
  const uid = `${options.namePrefix ?? 'vp'}_${profile}_${crypto.randomUUID().slice(0, 8)}`;
  await seedReadyMove();

  if (profile === 'nominal') {
    await setCap(request, 3);
    const series = await seedApprovedSeries(request, {
      name: `Finance ${uid}`,
      title: 'Why Debt Matters',
      episodeCount: 3,
      ownerKinds: ['video'],
      prefix: uid,
    });
    await seedEpisodeFieldDefinitions(request, series.channel.id, 2);

    const epPlanned = mustEp(series.episodes, 0);
    const epWaiting = mustEp(series.episodes, 1);
    const epHeld = mustEp(series.episodes, 2);
    const waitRunId = `run_${uid}_wait`;
    const heldRunId = `run_${uid}_held`;

    await seedRun(waitRunId, 'waiting', `Produce ${epWaiting.title}`, []);
    await patchEpisode(epWaiting.id, {
      status: 'waiting',
      requestedAt: new Date().toISOString(),
      activeRunId: waitRunId,
    });

    await seedRun(heldRunId, 'awaiting_approval', `Produce ${epHeld.title}`, []);
    await patchEpisode(epHeld.id, {
      status: 'held',
      currentStep: 'assembly',
      activeRunId: heldRunId,
    });
    await seedStepStates(epHeld.id, {
      investigation: 'done',
      script: 'done',
      material: 'done',
      assembly: 'held',
    });

    const videoType = findVideoOutputType(series.outputTypes);
    await seedOutput(epHeld.id, {
      id: `out_${uid}_video`,
      outputTypeId: videoType.id,
      step: 'assembly',
      kind: 'video',
      name: videoType.name,
      approver: 'owner',
      status: 'proposed',
      content: {
        draft: {
          path: `/media/episodes/${epHeld.id}/draft.mp4`,
          durationSec: 42,
          renderedAt: new Date().toISOString(),
        },
      },
      checklist: ['Audio matches narration timing.'],
    });
    await seedCuts(epHeld.id, [
      {
        id: `cut_${uid}_1`,
        chapterOrder: 1,
        order: 1,
        startSec: 0,
        endSec: 4,
        narration: 'Operating leases hide real debt off the headline balance sheet.',
        status: 'composed',
      },
      {
        id: `cut_${uid}_2`,
        chapterOrder: 1,
        order: 2,
        startSec: 4,
        endSec: 8,
        narration: 'Capitalizing lease commitments doubles effective leverage.',
        status: 'composed',
      },
    ]);
    await seedEpisodeComposition(epHeld.id, series.outputTypes, [
      { id: `cut_${uid}_1`, startSec: 0, endSec: 4 },
      { id: `cut_${uid}_2`, startSec: 4, endSec: 8 },
    ]);

    return {
      profile,
      series,
      channelId: series.channel.id,
      seriesId: series.seriesId,
      episodeId: epHeld.id,
      episodesByStatus: {
        planned: epPlanned.id,
        waiting: epWaiting.id,
        held: epHeld.id,
      },
      runIds: [waitRunId, heldRunId],
    };
  }

  if (profile === 'boundary') {
    await setCap(request, 1);
    const series = await seedApprovedSeries(request, {
      name: `Boundary ${uid}`,
      title: 'A',
      episodeCount: 5,
      ownerKinds: ['video'],
      prefix: uid,
    });
    const epPlanned = mustEp(series.episodes, 0);
    const epWaiting = mustEp(series.episodes, 1);
    const epFailed = mustEp(series.episodes, 2);
    const epCancelled = mustEp(series.episodes, 3);
    const epDone = mustEp(series.episodes, 4);

    const waitRunId = `run_${uid}_wait`;
    await seedRun(waitRunId, 'waiting', `Produce ${epWaiting.title}`, []);
    await patchEpisode(epWaiting.id, {
      status: 'waiting',
      requestedAt: new Date().toISOString(),
      activeRunId: waitRunId,
    });
    await patchEpisode(epFailed.id, {
      status: 'failed',
      currentStep: 'script',
      failedTask: 'episode.script.draft',
      failedError: 'Checklist exhausted after max rounds.',
      checklistExhausted: true,
    });
    await patchEpisode(epCancelled.id, {
      status: 'cancelled',
      currentStep: 'script',
    });
    await patchEpisode(epDone.id, { status: 'done' });
    await seedCuts(epDone.id, [
      {
        id: `cut_${uid}_unresolved`,
        chapterOrder: 1,
        order: 1,
        startSec: 0,
        endSec: 3,
        narration: 'Unresolved move cut.',
        status: 'waiting-move',
      },
    ]);

    return {
      profile,
      series,
      channelId: series.channel.id,
      seriesId: series.seriesId,
      episodeId: epPlanned.id,
      episodesByStatus: {
        planned: epPlanned.id,
        waiting: epWaiting.id,
        failed: epFailed.id,
        cancelled: epCancelled.id,
        done: epDone.id,
      },
      runIds: [waitRunId],
    };
  }

  // stress profile: 12 planned episodes, 120-char title, long unbroken tokens, max steps, every status
  await setCap(request, 10);
  const series = await seedApprovedSeries(request, {
    name: `Stress ${uid}`,
    title: 'Stress Series',
    episodeCount: 12,
    ownerKinds: ['video'],
    prefix: uid,
  });
  await seedEpisodeFieldDefinitions(request, series.channel.id, 5);

  const epHeld = mustEp(series.episodes, 0);
  const epPlanned = mustEp(series.episodes, 1);
  const epWaiting = mustEp(series.episodes, 2);
  const epProducing = mustEp(series.episodes, 3);
  const epFailed = mustEp(series.episodes, 4);
  const epCancelled = mustEp(series.episodes, 5);
  const epDone = mustEp(series.episodes, 6);
  const runIds: string[] = [];

  const waitRunId = `run_${uid}_wait`;
  const prodRunId = `run_${uid}_prod`;
  const heldRunId = `run_${uid}_held`;
  runIds.push(waitRunId, prodRunId, heldRunId);

  await seedRun(waitRunId, 'waiting', `Produce ${epWaiting.title}`, []);
  await patchEpisode(epWaiting.id, {
    status: 'waiting',
    requestedAt: new Date().toISOString(),
    activeRunId: waitRunId,
  });

  await seedRun(prodRunId, 'running', `Produce ${epProducing.title}`, []);
  await patchEpisode(epProducing.id, {
    status: 'producing',
    currentStep: 'material',
    activeRunId: prodRunId,
  });

  await patchEpisode(epFailed.id, {
    status: 'failed',
    currentStep: 'script',
    failedTask: 'episode.script.draft',
    failedError: `Error token ${STRESS_LONG_TOKEN}`,
    checklistExhausted: false,
  });

  await patchEpisode(epCancelled.id, { status: 'cancelled', currentStep: 'script' });
  await patchEpisode(epDone.id, { status: 'done' });

  await seedRun(heldRunId, 'awaiting_approval', `Produce ${epHeld.title}`, []);
  await patchEpisode(epHeld.id, {
    status: 'held',
    currentStep: 'assembly',
    activeRunId: heldRunId,
  });
  await seedStepStates(epHeld.id, {
    investigation: 'done',
    script: 'done',
    material: 'done',
    assembly: 'held',
  });

  const videoType = findVideoOutputType(series.outputTypes);
  await seedOutput(epHeld.id, {
    id: `out_${uid}_stress_video`,
    outputTypeId: videoType.id,
    step: 'assembly',
    kind: 'video',
    name: STRESS_OUTPUT_NAME,
    approver: 'owner',
    status: 'proposed',
    content: {
      draft: {
        path: `/media/episodes/${epHeld.id}/draft.mp4`,
        durationSec: 185,
        renderedAt: new Date().toISOString(),
      },
    },
    checklist: Array.from({ length: 6 }, (_, i) => `Stress check ${i + 1}`),
  });

  await seedCuts(
    epHeld.id,
    Array.from({ length: 8 }, (_, idx) => ({
      id: `cut_${uid}_s_${idx + 1}`,
      chapterOrder: 1,
      order: idx + 1,
      startSec: idx * 5,
      endSec: (idx + 1) * 5,
      narration: `${idx + 1}. ${STRESS_NARRATION}`,
      status: idx === 7 ? 'waiting-move' : 'composed',
    })),
  );
  await seedEpisodeComposition(
    epHeld.id,
    series.outputTypes,
    Array.from({ length: 7 }, (_, idx) => ({
      id: `cut_${uid}_s_${idx + 1}`,
      startSec: idx * 5,
      endSec: (idx + 1) * 5,
    })),
  );

  return {
    profile,
    series,
    channelId: series.channel.id,
    seriesId: series.seriesId,
    episodeId: epHeld.id,
    episodesByStatus: {
      planned: epPlanned.id,
      waiting: epWaiting.id,
      producing: epProducing.id,
      held: epHeld.id,
      failed: epFailed.id,
      cancelled: epCancelled.id,
      done: epDone.id,
    },
    runIds,
  };
}
