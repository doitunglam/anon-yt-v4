import type { Locator, Page } from '@playwright/test';
import type { ChannelDetail, OutputType } from '@aio/contract';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  card,
  channelCard,
  expandStep,
  findContext,
  openChannelDetail,
  openEditChannelModal,
  stepRow,
  drawerEntered,
} from './support/app.js';
import { formatContext, openContextPage } from './support/contexts.js';
import { expectRowRhythm } from './support/oracles.js';
import {
  STRESS_CHANNEL_NAME,
  seedBoundaryProfile,
  seedNominalProfile,
  seedStressProfile,
} from './support/profiles.js';
import type { ChannelsApi } from './support/api.js';

/**
 * Row rhythm (`RULE-row-rhythm`, D14, `docs/ui-checklist.md` H7, `[UIC-H7]`).
 *
 * One repeated list reads as one column of equal lines: equal row height at rest (±1px), one line per
 * row with its text, icons and controls centred, equal sibling gaps, one shared line-height token per
 * row, and a `32px` step header including its review control. `expectRowRhythm`
 * (`support/oracles/rhythm.ts`) measures it at `320/375/768/1440 × light/dark` on the nominal and
 * stress profiles, in every reachable state (rest, another row in edit mode, dragging, pending, 0 / 1
 * / many rows, a 120-character name, `Show more` expanded).
 *
 * Each case is RED on `e1e735b` for the D14 defect and reports the measured pixels, so the failure
 * names the list, the row and the numbers (`specs/changes/channel/test-list.md`).
 */

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 667 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;
const STEP_IDS = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;

/**
 * A tiny fixture page the oracle itself is proved on: two correct rows, and one list per defect the
 * oracle must catch. Each list uses plain HTML with inline `style` (lint relaxes the UI rules in
 * `e2e/`), so the oracle is tested against the geometry it reads, not against the app.
 */
const FIXTURE_PAGE = `<!doctype html><html><body style="margin:0;font:14px/20px sans-serif">
  <div role="list" aria-label="equal">
    <div role="listitem" style="display:grid;grid-template-columns:44px minmax(0,1fr) 88px;align-items:center;min-height:44px">
      <button style="height:44px;width:44px">a</button><span>Alpha</span><button style="height:44px;width:44px">x</button>
    </div>
    <div role="listitem" style="display:grid;grid-template-columns:44px minmax(0,1fr) 88px;align-items:center;min-height:44px">
      <button style="height:44px;width:44px">a</button><span>Beta</span><button style="height:44px;width:44px">x</button>
    </div>
  </div>
  <div role="list" aria-label="unequal">
    <div role="listitem" style="min-height:44px;display:flex;align-items:center"><span>Alpha</span></div>
    <div role="listitem" style="min-height:60px;display:flex;align-items:center"><span>Beta</span></div>
  </div>
  <div role="list" aria-label="wrapped">
    <div role="listitem" style="align-items:center;min-height:44px;display:flex;flex-wrap:wrap;width:120px;gap:4px">
      <span>Alpha</span><span>Beta</span>
      <button style="height:44px;width:44px">x</button>
      <button style="height:44px;width:44px">y</button>
    </div>
  </div>
  <div role="list" aria-label="off-centre">
    <div role="listitem" style="height:44px;display:flex;align-items:flex-start;gap:4px">
      <span>Alpha</span><span style="margin-left:auto">Beta</span>
    </div>
  </div>
  <div role="list" aria-label="uneven-gaps">
    <div role="listitem" style="height:44px;margin-bottom:4px"><span>Alpha</span></div>
    <div role="listitem" style="height:44px;margin-bottom:20px"><span>Beta</span></div>
    <div role="listitem" style="height:44px;margin-bottom:4px"><span>Gamma</span></div>
  </div>
  <div role="list" aria-label="line-height">
    <div role="listitem" style="height:45px;display:flex;align-items:center;gap:8px">
      <span style="line-height:42px">Alpha</span><span style="line-height:23.25px">Beta</span>
    </div>
  </div>
  <div role="list" aria-label="headers">
    <div role="listitem" style="width:360px;height:32px;display:flex;align-items:center">
      <h3 style="margin:0;line-height:32px;font-size:16px">Script</h3>
      <label style="margin-left:auto;line-height:32px"><input type="checkbox"> Pause for review</label>
    </div>
    <div role="listitem" style="width:360px;height:32px;display:flex;align-items:center">
      <h3 style="margin:0;line-height:32px;font-size:16px">Material</h3>
      <label style="margin-left:auto;line-height:32px"><input type="checkbox"> Pause for review</label>
    </div>
  </div>
  <div role="list" aria-label="tall-headers">
    <div role="listitem" style="width:360px;height:52px;display:flex;align-items:center;flex-wrap:wrap">
      <h3 style="margin:0;line-height:32px;font-size:16px">Script</h3>
      <label style="line-height:32px"><input type="checkbox" style="height:44px;width:44px"> Pause for review</label>
    </div>
    <div role="listitem" style="width:360px;height:32px;display:flex;align-items:center">
      <h3 style="margin:0;line-height:32px;font-size:16px">Material</h3>
      <label style="margin-left:auto;line-height:32px"><input type="checkbox"> Pause for review</label>
    </div>
  </div>
  <div role="list" aria-label="titles">
    <div role="listitem" style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;width:300px">
      <button style="min-height:44px;flex:1;text-align:left;padding:0;border:0;background:none;font:600 17px/1.4 sans-serif">Nominal Finance</button>
      <span role="status" style="display:inline-flex;align-items:center;height:26px;padding:0 10px;border-radius:99px;font-size:13px">Ready</span>
    </div>
  </div>
</body></html>`;
const SCHEMES = ['light', 'dark'] as const;

function contextLabel(viewport: { width: number; height: number }, scheme: string): string {
  return `${viewport.width}x${viewport.height} ${scheme}`;
}

/** One list per production step, so a failure names the step it came from. */
function rowsPerStep(
  page: Page,
  steps: readonly string[] = STEP_IDS,
): Array<{ name: string; rows: Locator }> {
  return steps.map((step) => ({
    name: `Production plan output rows in ${step}`,
    rows: stepRow(page, step).getByTestId(TID.outputItem),
  }));
}

/** Every output row of the plan, across steps, in the order the card lists them. */
function allOutputRows(page: Page): Locator {
  return card(page, UI.outputPlanSectionHeading.name).getByTestId(TID.outputItem);
}

/** The profile facts of the channel header (`dl` cells: a field name and its value). */
function profileFacts(page: Page): Locator {
  return page.getByTestId(TID.profileFieldItem);
}

/** The channel card's name trigger, matched by the name the owner sees. */
function cardNameTrigger(page: Page, name: string): Locator {
  return channelCard(page, name).getByRole(UI.channelCardSelectButton(name).role, {
    name: UI.channelCardSelectButton(name).name,
    exact: true,
  });
}

/**
 * Sets viewport and colour scheme as an owner's machine would and waits for Mantine to repaint before
 * anything is measured.
 */
async function applyContext(
  page: Page,
  viewport: { width: number; height: number },
  scheme: 'light' | 'dark',
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: scheme });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme')),
    )
    .toBe(scheme);
}

/** A channel with exactly one output per step (the 1-row boundary for every step). */
async function seedOneOutputPerStep(api: ChannelsApi): Promise<ChannelDetail> {
  const channel = await api.create({
    name: 'Rhythm Single',
    niche: 'custom',
    language: 'English',
    description: 'One output per step.',
  });
  const kindFor: Record<(typeof STEP_IDS)[number], OutputType['kind']> = {
    topic: 'series-plan',
    investigation: 'fact-sheet',
    script: 'script',
    material: 'moves',
    assembly: 'video',
  };
  await api.updateOutputPlan(
    channel.id,
    STEP_IDS.map((step) => ({
      name: `Only ${step}`,
      kind: kindFor[step],
      step,
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'owner' as const,
      settings: {},
    })),
  );
  return api.get(channel.id);
}

/**
 * Closes an editor modal, answering the in-place dirty-close confirm when it appears. A modal whose
 * draft is clean (the attribute rows were only focused) closes on `Escape` at once.
 */
async function closeEditor(page: Page, modal: Locator): Promise<void> {
  const discard = modal.getByRole(UI.discardChangesButton.role, {
    name: UI.discardChangesButton.name,
  });
  const cancel = modal.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name });
  await page.keyboard.press('Escape');
  if ((await modal.count()) === 0) return;
  if ((await discard.count()) > 0) {
    await discard.click();
    await expect(modal).toHaveCount(0);
    return;
  }
  if ((await cancel.count()) > 0) await cancel.click();
  if ((await discard.count()) > 0) await discard.click();
  await expect(modal).toHaveCount(0);
}

test('[UIC-H7] the row-rhythm oracle passes on a correct fixture and fails on each defect it names', async ({
  page,
}) => {
  await page.setContent(FIXTURE_PAGE);
  /** One fixture list, by its accessible name; every list holds only list items. */
  const list = (name: string) =>
    page.getByRole('list', { name, exact: true }).getByRole('listitem');

  // Correct lists pass: equal rows, one line per row with centred content, equal gaps, 32px headers.
  await expectRowRhythm(list('equal'), { label: 'fixture: equal rows' });
  await expectRowRhythm(list('headers'), {
    label: 'fixture: 32px step headers',
    header: true,
    lineBox: 32,
    gaps: false,
    heights: false,
  });

  // Equal-height violation names both rows and their measured heights.
  await expect(
    expectRowRhythm(list('unequal'), { label: 'fixture: unequal rows' }),
  ).rejects.toThrow(/unequal rows: row 2 .* is 60px tall, but row 1 .* is 44px/m);

  // A second line of controls is reported with the y it starts at.
  await expect(
    expectRowRhythm(list('wrapped'), { label: 'fixture: wrapped actions' }),
  ).rejects.toThrow(/wrapped actions: row 1 .*breaks into a second line .*at y=/i);

  // Off-centre content names the element, its centre and the row box centre.
  await expect(
    expectRowRhythm(list('off-centre'), { label: 'fixture: off-centre' }),
  ).rejects.toThrow(/off-centre: row 1 .*off the row box centre/m);

  // Unequal sibling gaps.
  await expect(expectRowRhythm(list('uneven-gaps'), { label: 'fixture: gaps' })).rejects.toThrow(
    /gaps: gap before row 3 .* but the first gap is/m,
  );

  // A component's own inflated line box.
  await expect(
    expectRowRhythm(list('line-height'), { label: 'fixture: line height' }),
  ).rejects.toThrow(/line height: row 1 .*line box .*overrode the shared line-height token/m);

  // A step header taller than the 32px line box.
  await expect(
    expectRowRhythm(list('tall-headers'), {
      label: 'fixture: tall step header',
      header: true,
      lineBox: 32,
      gaps: false,
      heights: false,
    }),
  ).rejects.toThrow(/tall step header: row 1 .* is 52px tall, not the 32px line box/m);

  // A status pill 9px above the name's line.
  await expect(
    expectRowRhythm(
      list('titles'),
      {
        label: 'fixture: title row',
        gaps: false,
        heights: false,
        allowWrappedText: true,
        lineHeight: false,
      },
      page.getByRole('status', { name: 'Ready' }),
    ),
  ).rejects.toThrow(/title row: row 1 .*centre-y .*off the first line box centre/m);
});

test('[UIC-H7] [REQ-channel-030.S1] production plan output rows and step headers keep one 32px rhythm at every viewport and scheme', async ({
  page,
  channelsApi,
}) => {
  test.setTimeout(240_000);
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);

  for (const viewport of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      const where = contextLabel(viewport, scheme);
      await applyContext(page, viewport, scheme);

      // Five steps, each with one header and at least one output row, in the collapsed plan.
      await expect(page.getByTestId(TID.stepTimelineItem('topic'))).toHaveCount(1);
      await expect(allOutputRows(page).first()).toBeVisible();
      expect(await page.getByTestId(TID.stepTimelineItem('assembly')).count()).toBe(1);

      // D14 + D17: each step header is ONE 32px line box, and the five bottom gate rows keep equal height and rhythm.
      for (const step of STEP_IDS) {
        await expectRowRhythm(stepRow(page, step), {
          label: `${where} :: step header ${step}`,
          header: true,
          lineBox: 32,
          gaps: false,
        });
      }
      await expectRowRhythm(
        STEP_IDS.map((step) => stepRow(page, step)),
        { label: `${where} :: the five step headers`, header: true, lineBox: 32, gaps: false },
      );
      await expectRowRhythm(page.getByTestId(TID.stepGateRow), {
        label: `${where} :: the five step gate rows`,
        gaps: false,
      });

      // D14: output rows are equal and single-line inside a step and across the whole plan.
      for (const list of rowsPerStep(page)) {
        await expectRowRhythm(list.rows, { label: `${where} :: ${list.name}` });
      }
      await expectRowRhythm(allOutputRows(page), {
        label: `${where} :: every output row across steps`,
        gaps: false,
      });
    }
  }
});

test('[UIC-H7] [REQ-channel-030.S6] output rows stay one line at 0/1/many rows and with Show more expanded', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(240_000);
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);
  const onePerStep = await seedOneOutputPerStep(channelsApi);

  const cases = ['CTX-01', 'CTX-03', 'CTX-05', 'CTX-08', 'CTX-10'].map((id) => findContext(id));

  for (const spec of cases) {
    const session = await openContextPage(browser, spec);
    try {
      const where = formatContext(spec);
      // 1 row per step, the 14-row plan, and the stress plan under a 120-character channel name.
      for (const channel of [onePerStep, nominal.channel, stress.channel]) {
        await openChannelDetail(session.page, channel.id, channel.name);
        await expect(allOutputRows(session.page).first()).toBeVisible();
        for (const list of rowsPerStep(session.page)) {
          await expectRowRhythm(list.rows, { label: `${where} :: ${list.name}` });
        }
        await expectRowRhythm(allOutputRows(session.page), {
          label: `${where} :: every output row across steps`,
          gaps: false,
        });
      }

      // `Show more` expanded: the rows that were collapsed join the same one-line list.
      await openChannelDetail(session.page, stress.channel.id, stress.channel.name);
      await expandStep(session.page, 'Script', 1);
      await expandStep(session.page, 'Assembly', 2);
      await expectRowRhythm(stepRow(session.page, 'script').getByTestId(TID.outputItem), {
        label: `${where} :: Script rows after Show more`,
      });
      await expectRowRhythm(stepRow(session.page, 'assembly').getByTestId(TID.outputItem), {
        label: `${where} :: Assembly rows after Show more`,
      });
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H7] [REQ-channel-030.S2] output rows keep one line while a row is dragged and while a reorder is in flight', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(180_000);
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  // 1440px, where the plan's rows do render on one line: this journey proves the oracle accepts the
  // dragging and pending states themselves (the 375px defects are the S6 and S1 journeys above).
  const spec = findContext('CTX-10');
  const where = formatContext(spec);
  const session = await openContextPage(browser, spec);
  try {
    await openChannelDetail(session.page, channel.id, channel.name);
    await expandStep(session.page, 'Assembly', 2);
    const assemblyRows = stepRow(session.page, 'assembly').getByTestId(TID.outputItem);
    const dragged = assemblyRows.filter({ hasText: 'Thumbnail B' });

    // Dragging: the lifted row keeps its one line box, and so does every sibling.
    const handle = UI.dragOutputHandle('Thumbnail B');
    const grip = session.page.getByRole(handle.role, { name: handle.name });
    const secondRow = assemblyRows.nth(2);
    const box = await grip.boundingBox();
    const target = await secondRow.boundingBox();
    expect(box).not.toBeNull();
    expect(target).not.toBeNull();
    await session.page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await session.page.mouse.down();
    await session.page.mouse.move(box!.x + box!.width / 2, target!.y + 4, { steps: 8 });
    try {
      await expect(dragged).toHaveAttribute('data-dragging', 'true');
      await expectRowRhythm(assemblyRows, {
        label: `${where} :: Assembly rows while Thumbnail B is dragged`,
        gaps: false,
      });

      // In flight: the drop's write is a passive batch sent 250 ms later (`D18`). Hold it at the
      // route, prove every row keeps its line while it is in flight and that no toast is raised.
      let release = (): void => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let arrive = (): void => {};
      const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      let heldOnce = false;
      const hold = async (route: Parameters<Parameters<Page['route']>[1]>[0]): Promise<void> => {
        // Only the reorder's own write is held; anything else this page sends goes through.
        if (heldOnce || route.request().method() !== 'PUT') {
          await route.continue();
          return;
        }
        heldOnce = true;
        arrive();
        await held;
        await route.continue();
      };
      await session.page.route(`**/channels/${channel.id}/output-plan`, hold);
      try {
        await session.page.mouse.up();
        await arrived;
        await expect(session.page.getByTestId(TID.toastItem)).toHaveCount(0);
        await expectRowRhythm(assemblyRows, {
          label: `${where} :: Assembly rows while a reorder is in flight`,
          gaps: false,
        });
        release();
        await expect
          .poll(
            async () =>
              (await channelsApi.get(channel.id)).outputPlan.types
                .filter((type) => type.step === 'assembly')
                .map((type) => type.name),
            { message: 'the held reorder reaches the server' },
          )
          .toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);
      } finally {
        release();
        await session.page.unroute(`**/channels/${channel.id}/output-plan`, hold);
      }
    } finally {
      // A drag that never reached its drop leaves the row lifted; the next test starts fresh.
      await session.page.mouse.up().catch(() => undefined);
    }
  } finally {
    await session.close();
  }
});

test('[UIC-H7] [REQ-channel-034.S5] attribute table rows and check rows keep one rhythm at rest, while another row is edited, and on the 0/1/many boundaries', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(240_000);
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const boundary = await seedBoundaryProfile(channelsApi);

  for (const ctx of ['CTX-01', 'CTX-05', 'CTX-11'] as const) {
    const spec = findContext(ctx);
    const session = await openContextPage(browser, spec);
    const stacked = spec.viewport.width < 768;
    try {
      const where = formatContext(spec);

      // Channel fields at rest, then with a second row in edit mode: the edited row grows, its
      // siblings keep the resting line, and one line-height token stays shared.
      for (const channel of [nominal.channel, boundary.fourFields]) {
        await openChannelDetail(session.page, channel.id, channel.name);
        const modal = await openEditChannelModal(session.page);
        const rows = modal.getByTestId(TID.attributeRow);
        await expect(rows.first()).toBeVisible();
        await expectRowRhythm(rows, {
          label: `${where} :: Edit channel attribute rows at rest`,
          // Below `sm` the table stacks by design (`RULE-attribute-table`); each cell is still one line.
          singleLine: !stacked,
          gaps: false,
        });

        const second = rows.nth(1);
        await second
          .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
          .first()
          .click();
        await expect.poll(() => second.getAttribute('data-expanded')).toBe('true');
        await expectRowRhythm(rows, {
          label: `${where} :: Edit channel attribute rows while another row is edited`,
          ignoreExpandedRows: true,
          singleLine: !stacked,
          gaps: false,
        });
        await closeEditor(session.page, modal);
      }

      // Check rows: the one-output channel's brief editor, with 2 checks added.
      await openChannelDetail(session.page, boundary.oneOutput.id, boundary.oneOutput.name);
      await expect(
        card(session.page, UI.outputPlanSectionHeading.name).getByTestId(TID.outputItem),
      ).toHaveCount(1);
      const pencil = UI.editOutputBriefButton('Briefing');
      await session.page.getByRole(pencil.role, { name: pencil.name }).click();
      const dialog = UI.editOutputModal('Briefing');
      const editor = session.page.getByRole(dialog.role, { name: dialog.name });
      await expect(editor).toBeVisible();
      await drawerEntered(editor);
      await editor.getByRole(UI.addCheckButton.role, { name: UI.addCheckButton.name }).click();
      await editor.getByRole(UI.addCheckButton.role, { name: UI.addCheckButton.name }).click();
      const checks = editor.getByTestId(TID.checkRow);
      await expect(checks).toHaveCount(3);
      await expectRowRhythm(checks, { label: `${where} :: check rows` });
      await closeEditor(session.page, editor);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H7] [REQ-channel-037.S1] channel card title rows and meta lines keep one rhythm at every viewport and scheme', async ({
  page,
  channelsApi,
}) => {
  test.setTimeout(240_000);
  await channelsApi.removeAll();
  await seedNominalProfile(channelsApi);
  await seedStressProfile(channelsApi);
  const names = (await channelsApi.list()).map((channel) => channel.name);

  for (const viewport of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      const where = contextLabel(viewport, scheme);
      await page.goto('/channels');
      await applyContext(page, viewport, scheme);
      await expect(
        page.getByRole(UI.channelsPageHeading.role, { name: UI.channelsPageHeading.name }),
      ).toBeVisible();

      // Meta lines: one line per card, equal across the list.
      const metas = page.getByTestId(TID.channelCardMeta);
      await expect(metas.first()).toBeVisible();
      await expectRowRhythm(metas, {
        label: `${where} :: channel card meta lines`,
        gaps: false,
      });

      // Title rows: the status pill's word sits on the name's first line box. The audit measured
      // -8.8px at 320/375, where the pill centres on the 44px trigger box, not the 20px text line.
      for (const name of names) {
        await expect(channelCard(page, name)).toBeVisible();
        await expectRowRhythm(
          cardNameTrigger(page, name),
          {
            label: `${where} :: channel card title row "${name}"`,
            gaps: false,
            heights: false,
            allowWrappedText: true,
          },
          channelCard(page, name).getByTestId(TID.entityStatusBadge),
        );
      }

      // The 120-character stress name keeps its line too.
      await expect(channelCard(page, STRESS_CHANNEL_NAME)).toBeVisible();
      await expectRowRhythm(
        cardNameTrigger(page, STRESS_CHANNEL_NAME),
        {
          label: `${where} :: 120-character channel card title row`,
          gaps: false,
          heights: false,
          allowWrappedText: true,
        },
        channelCard(page, STRESS_CHANNEL_NAME).getByTestId(TID.entityStatusBadge),
      );
    }
  }
});

test('[UIC-H7] [REQ-channel-033.S1] profile-header facts reserve one row height, an unset field included', async ({
  page,
  channelsApi,
}) => {
  test.setTimeout(180_000);
  await channelsApi.removeAll();
  // Three channel fields, two filled and one left unset, so the `Not set · Add value` fact renders
  // beside two value facts (the audit measured 90px against 66px at 320, 56 against 50 at 768).
  const channel = await channelsApi.create({
    name: 'Rhythm Facts',
    niche: 'custom',
    language: 'English',
    description: 'Three channel fields, one of them unset.',
  });
  const saved = await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    channelsApi.textField('Target audience'),
    channelsApi.textField('House tone'),
    channelsApi.textField('Sponsor policy'),
  ]);
  await channelsApi.setFieldValues(
    channel.id,
    {
      [saved.fieldDefinitions.find((definition) => definition.label === 'Target audience')!.key]:
        'Retail investors',
      [saved.fieldDefinitions.find((definition) => definition.label === 'House tone')!.key]:
        'Calm and direct',
    },
    'channel',
  );

  for (const viewport of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      const where = contextLabel(viewport, scheme);
      await openChannelDetail(page, channel.id, channel.name);
      await applyContext(page, viewport, scheme);
      await expect(profileFacts(page)).toHaveCount(3);
      await expect(
        page.getByRole(UI.addFieldValueButton('Sponsor policy').role, {
          name: UI.addFieldValueButton('Sponsor policy').name,
        }),
      ).toBeVisible();
      await expectRowRhythm(profileFacts(page), {
        label: `${where} :: profile-header facts`,
        singleLine: false,
        gaps: false,
      });
    }
  }
});
