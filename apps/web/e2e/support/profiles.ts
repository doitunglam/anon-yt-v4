import type { Page, Route } from '@playwright/test';
import type { ChannelActivitySummary, ChannelDetail, FieldDefinitionInput } from '@aio/contract';
import type { ChannelsApi } from './api.js';
import { e2eSlot } from './stack.js';

/**
 * Shared data-profile fixtures for the Channel UI test suite (`specs/changes/channel/test-list.md`).
 *
 * Every profile seeds real records over the slot API (`ChannelsApi`) without mocking server writes.
 * Stage 1 does not yet produce live episode activity on the backend, so `withActivityOverlay` layers
 * a `ChannelActivitySummary` onto the real API GET responses when exercising the conditional
 * `ActivityZone` and its `#outputs-review-map` anchor (`REQ-channel-029`).
 */

export type DataProfileName = 'nominal' | 'boundary' | 'stress';

/** Exact 120-char unbroken channel name (max `ChannelNameSchema` length). */
export const STRESS_CHANNEL_NAME = 'StressChannelNameUnbrokenToken'.repeat(4); // 120 chars

/** Single-sentence unbroken URL description (<= 500 chars) to stress wrapping & HoverCard cap. */
export const STRESS_URL_DESCRIPTION =
  'https://filings.example.com/archive/2026/quarterly-10q-macro-liquidity-spread-breakdown-unbroken-segment-alpha-beta-gamma-delta-epsilon-zeta-eta-theta-iota-kappa-lambda-mu-nu-xi-omicron-pi-rho-sigma-tau-upsilon-phi-chi-psi-omega-report';

/** Long unbroken token for custom field summary values (stresses `DescriptionCard` wrap). */
export const STRESS_URL_VALUE =
  'https://cdn.example.com/guidelines/channel-style-handbook-2026-edition-unbroken-reference-identifier-000111222333444555666777888999';

export const STRESS_LANGUAGE = 'English-International-Broadcast-Standard';

/** Long multi-word field label (>= 40 chars) that exceeds the AttributeTable Name column width. */
export const STRESS_LONG_FIELD_LABEL = 'Quarterly Regulatory Risk Disclosure Standard';
export const STRESS_LONG_UNBROKEN_FIELD_LABEL = 'UnbrokenAttributeLabel'.repeat(5);

export const WAITING_ACTIVITY: ChannelActivitySummary = {
  producing: true,
  waitingCount: 2,
  activeItemsCount: 3,
};

export const PRODUCING_ACTIVITY: ChannelActivitySummary = {
  producing: true,
  waitingCount: 0,
  activeItemsCount: 2,
};

export interface NominalSeed {
  channel: ChannelDetail;
  setupChannel: ChannelDetail;
}

export interface BoundarySeed {
  emptySetup: ChannelDetail;
  oneOutput: ChannelDetail;
  exactThreeFields: ChannelDetail;
  fourFields: ChannelDetail;
}

export interface StressSeed {
  channel: ChannelDetail;
  setupChannel: ChannelDetail;
}

function ownerField(label: string, kind: 'text' | 'lines' = 'text'): FieldDefinitionInput {
  return { label, kind, filledBy: 'owner', instruction: '', givenTo: [] };
}

function aiField(label: string, kind: 'text' | 'lines' = 'text'): FieldDefinitionInput {
  return {
    label,
    kind,
    filledBy: 'ai',
    instruction: `Extract ${label.toLowerCase()} from sources.`,
    givenTo: [],
  };
}

/**
 * Nominal profile: standard finance preset channel (14 outputs, valid plan, 3 preset channel fields
 * with short values) plus a custom `Setup` channel (`planRefusal: "No outputs"`) so both `Ready`
 * and `Setup` status badges appear on `/channels`.
 */
export async function seedNominalProfile(api: ChannelsApi): Promise<NominalSeed> {
  const channel = await api.create({
    name: 'Nominal Finance',
    niche: 'finance',
    language: 'English',
    description:
      'Weekly macroeconomic breakdowns covering central bank liquidity, treasury yields, credit spreads, and long-horizon equity cycles in plain language.',
  });
  const activeChannelFields = channel.fieldDefinitions.filter(
    (def) => def.level === 'channel' && !def.removed,
  );
  const values: Record<string, string> = {};
  for (const def of activeChannelFields) {
    values[def.key] = `Standard ${def.label}`;
  }
  if (Object.keys(values).length > 0) {
    await api.setFieldValues(channel.id, values, 'channel');
  }

  const setupChannel = await api.create({
    name: 'Nominal Setup',
    niche: 'custom',
    language: 'English',
    description: 'New custom channel awaiting its first output.',
  });

  return {
    channel: await api.get(channel.id),
    setupChannel,
  };
}

/**
 * Boundary profile (complete 0 / 1 / 3 / 4 / many):
 * - `emptySetup`: 1-char name, empty description, 0 outputs (`Setup` / `"No outputs"`), 0 fields
 * - `oneOutput`: 1 output, 1 owner gate, 1 channel field (singular `"1 output"`, `"1 owner gate"`, `"1 field"`)
 * - `exactThreeFields`: exactly 3 active channel fields + 3 values (at `FIELD_PREVIEW`/`SUMMARY_PREVIEW` = 3 -> NO `Show N more`)
 * - `fourFields`: 4 active channel fields + 4 values (`PREVIEW + 1` -> `Show 1 more`)
 */
export async function seedBoundaryProfile(api: ChannelsApi): Promise<BoundarySeed> {
  const emptySetup = await api.create({
    name: 'A',
    niche: 'custom',
    language: 'English',
    description: '',
  });

  const one = await api.create({
    name: 'Boundary One',
    niche: 'custom',
    language: 'English',
    description: 'Single output and field boundary.',
  });
  await api.updateOutputPlan(one.id, [
    {
      name: 'Briefing',
      kind: 'document',
      step: 'script',
      brief: 'Single output for singular count verification.',
      checklist: ['Verify source'],
      partChecklist: [],
      approver: 'owner',
      settings: {},
    },
  ]);
  await api.setFieldDefinitions(one.id, 'channel', [ownerField('Single Field')]);
  await api.setFieldDefinitions(one.id, 'series', []);
  await api.setFieldDefinitions(one.id, 'episode', []);

  const exactThree = await api.create({
    name: 'Boundary Three',
    niche: 'finance',
    language: 'English',
    description: 'Exactly three fields and three summary rows.',
  });
  const threeSaved = await api.setFieldDefinitions(exactThree.id, 'channel', [
    ownerField('Boundary One'),
    ownerField('Boundary Two'),
    ownerField('Boundary Three'),
  ]);
  const threeValues: Record<string, string> = {};
  for (const def of threeSaved.fieldDefinitions) {
    if (def.level === 'channel' && !def.removed) threeValues[def.key] = `Value ${def.label}`;
  }
  await api.setFieldValues(exactThree.id, threeValues, 'channel');

  const four = await api.create({
    name: 'Boundary Four',
    niche: 'finance',
    language: 'English',
    description: 'Four fields triggering Show 1 more.',
  });
  const fourSaved = await api.setFieldDefinitions(four.id, 'channel', [
    ownerField('Field Alpha'),
    ownerField('Field Beta'),
    ownerField('Field Gamma'),
    ownerField('Field Delta'),
  ]);
  const fourValues: Record<string, string> = {};
  for (const def of fourSaved.fieldDefinitions) {
    if (def.level === 'channel' && !def.removed) fourValues[def.key] = `Value ${def.label}`;
  }
  await api.setFieldValues(four.id, fourValues, 'channel');

  return {
    emptySetup,
    oneOutput: await api.get(one.id),
    exactThreeFields: await api.get(exactThree.id),
    fourFields: await api.get(four.id),
  };
}

/**
 * Stress profile:
 * - 120-char unbroken name, long unbroken URL description, long unbroken language token
 * - 16 outputs (14 finance preset + 2 extra `document` free-step outputs for cross-step moves)
 * - 5+ active fields per level (`channel`, `series`, `episode`) with preset field(s) soft-removed
 *   so `Removed fields` is populated and `Add preset fields` is enabled
 * - 5+ filled channel values including a long unbroken URL value (stresses `DescriptionCard` wrap
 *   and `Collapse` `Show 2 more`)
 * - Companion `setupChannel` with unbroken URL description and 0 outputs (`Setup` refusal `"No outputs"`)
 */
export async function seedStressProfile(api: ChannelsApi): Promise<StressSeed> {
  const created = await api.create({
    name: STRESS_CHANNEL_NAME,
    niche: 'finance',
    language: STRESS_LANGUAGE,
    description: STRESS_URL_DESCRIPTION,
  });

  // Add 2 free-step `document` outputs on top of the 14 finance preset outputs (16 total).
  await api.updateOutputPlan(created.id, [
    ...created.outputPlan.types,
    {
      name: 'Compliance Brief',
      kind: 'document',
      step: 'script',
      brief:
        'Cross-step legal disclaimer document covering risk warnings and source attributions for every broadcast.',
      checklist: ['Verify SEC filing date', 'Confirm disclaimer wording'],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    },
    {
      name: 'Source Dossier',
      kind: 'document',
      step: 'investigation',
      brief: 'Primary filings dossier that can move across pipeline steps.',
      checklist: ['Attach 10-K links'],
      partChecklist: [],
      approver: 'owner',
      settings: {},
    },
  ]);

  // Keep `target-audience` active, omit `house-tone` & `disclaimer-tagline` so they become
  // soft-removed presets (enabling `Add preset fields` and populating Removed fields), and add 4
  // custom fields -> 5 active channel fields + 2 removed preset fields.
  const withChannelFields = await api.setFieldDefinitions(created.id, 'channel', [
    {
      key: 'target-audience',
      label: 'Target Audience',
      kind: 'text',
      filledBy: 'owner',
      instruction: '',
      givenTo: [],
    },
    ownerField('Reference Handbook URL'),
    ownerField(STRESS_LONG_UNBROKEN_FIELD_LABEL),
    ownerField(STRESS_LONG_FIELD_LABEL),
    ownerField('Source Verification Policy', 'lines'),
  ]);

  // 5 active series fields (dropping preset series fields into removed).
  await api.setFieldDefinitions(created.id, 'series', [
    ownerField('Macro Theme'),
    aiField('Key Thesis'),
    aiField('Primary Filing Source'),
    ownerField('Series Cadence'),
    aiField('Risk Caveats', 'lines'),
  ]);

  // 5 active episode fields.
  await api.setFieldDefinitions(created.id, 'episode', [
    aiField('Opening Hook'),
    aiField('Filing Ticker'),
    ownerField('Sponsor Callout'),
    aiField('Data Table Summary', 'lines'),
    aiField('Closing CTA'),
  ]);

  // Fill all 5 active channel fields, including an unbroken URL value to test `DescriptionCard` wrap.
  const channelValues: Record<string, string | string[]> = {};
  for (const def of withChannelFields.fieldDefinitions) {
    if (def.level !== 'channel' || def.removed) continue;
    if (def.label === 'Reference Handbook URL') {
      channelValues[def.key] = STRESS_URL_VALUE;
    } else if (def.kind === 'lines') {
      channelValues[def.key] = ['Verify primary filings', STRESS_URL_VALUE];
    } else {
      channelValues[def.key] = `Stress value for ${def.label}`;
    }
  }
  await api.setFieldValues(created.id, channelValues, 'channel');

  const setupChannel = await api.create({
    name: 'StressSetupUnbrokenChannelName012345678901234567890123456789',
    niche: 'custom',
    language: 'English',
    description: STRESS_URL_DESCRIPTION,
  });

  return {
    channel: await api.get(created.id),
    setupChannel,
  };
}

/**
 * Overlays a live `ChannelActivitySummary` onto real `GET /channels/:id` and `GET /channels` API
 * responses while leaving every other response field untouched from Postgres.
 * Returns a cleanup callback that removes the route handler.
 */
export async function withActivityOverlay(
  page: Page,
  channelId: string,
  activity: ChannelActivitySummary,
): Promise<() => Promise<void>> {
  const apiUrl = e2eSlot().apiUrl;
  const detailPattern = `${apiUrl}/channels/${channelId}`;
  const listPattern = `${apiUrl}/channels`;

  const detailHandler = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const json = (await response.json()) as ChannelDetail;
    await route.fulfill({
      response,
      json: { ...json, activity },
    });
  };

  const listHandler = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const list = (await response.json()) as Array<{ id: string; activity: ChannelActivitySummary }>;
    await route.fulfill({
      response,
      json: list.map((item) => (item.id === channelId ? { ...item, activity } : item)),
    });
  };

  await page.route(detailPattern, detailHandler);
  await page.route(listPattern, listHandler);

  return async () => {
    await page.unroute(detailPattern, detailHandler);
    await page.unroute(listPattern, listHandler);
  };
}
