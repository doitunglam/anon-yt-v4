import type { Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  expandStep,
  openChannelDetail,
  openEditChannelModal,
  planGuideDrawer,
  stepRow,
} from './support/app.js';
import { expectNoTouchingRadii } from './support/oracles/radii.js';
import { seedPlaybookStressProfile } from './support/playbook-profiles.js';
import { resetPlaybook } from './support/playbook.js';
import { seedStressProfile } from './support/profiles.js';

/**
 * Corner radii & spacing (`RULE-no-touching-radii`, `docs/ui-checklist.md` H8, `[UIC-H8]`).
 *
 * Proves the `expectNoTouchingRadii` oracle on synthetic defects (double frame, adjacent below `xs`,
 * non-concentric nested container, flush-edge clipping, and fullscreen overlay with curved edges) and
 * verifies live pages, modals, and drawers at `320×640`, `768×1024`, and `1440×900` in light & dark.
 */

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

const SCHEMES = ['light', 'dark'] as const;

const FIXTURE_PAGE = `<!doctype html><html><body style="margin:0;padding:24px;font:14px/20px sans-serif">
  <section aria-label="clean-adjacent" style="display:flex;gap:10px;padding:16px;background:#fff">
    <button style="border:1px solid #ccc;border-radius:6px;padding:6px 12px;background:#f8fafc">Save</button>
    <button style="border:1px solid #ccc;border-radius:6px;padding:6px 12px;background:#f8fafc">Cancel</button>
  </section>
  <section aria-label="clean-concentric" style="padding:8px;border:1px solid #ccc;border-radius:14px;background:#fff">
    <div style="margin-bottom:8px">Card title</div>
    <div style="padding:8px;border:1px solid #ddd;border-radius:5px;background:#f8fafc">Inner</div>
  </section>
  <section aria-label="bad-double-frame" style="padding:16px">
    <div style="display:flex;align-items:center;padding:6px 10px;border:1px solid #ccc;border-radius:6px;background:#fff">
      <code style="border:1px solid #ddd;border-radius:10px;padding:2px 6px;background:#f1f5f9">field_key</code>
    </div>
  </section>
  <section aria-label="bad-nested-framed-row" style="padding:16px;border:1px solid #ccc;border-radius:14px;background:#fff">
    <div style="margin-bottom:12px">Card title</div>
    <div role="list" style="display:flex;flex-direction:column;gap:12px">
      <div role="listitem" style="padding:12px;border:1px solid #ccc;border-radius:10px;background:#fff">Row 1</div>
      <div role="listitem" style="padding:12px;border:1px solid #ccc;border-radius:10px;background:#fff">Row 2</div>
    </div>
  </section>
  <section aria-label="bad-adjacent" style="display:flex;gap:4px;padding:16px">
    <button style="border:1px solid #ccc;border-radius:10px;padding:6px 12px;background:#f8fafc">Approve</button>
    <button style="border:1px solid #ccc;border-radius:10px;padding:6px 12px;background:#f8fafc">Reject</button>
  </section>
  <section aria-label="bad-concentric" style="padding:4px;border:1px solid #ccc;border-radius:14px;background:#fff">
    <div style="padding:8px;border:1px solid #ddd;border-radius:14px;background:#f8fafc">Same radius inset</div>
  </section>
  <section aria-label="bad-nested-flush" style="border:1px solid #ccc;border-radius:14px;background:#fff">
    <div style="padding:12px;background:#e2e8f0;border-radius:0px">Unclipped square header</div>
  </section>
  <section aria-label="clean-scrolled-circle" style="margin:16px;border:1px solid #ccc;border-radius:14px;background:#fff">
    <div style="height:60px;overflow-y:auto;padding:0 16px">
      <div style="height:44px"></div>
      <div style="width:28px;height:28px;border-radius:14px;background:#e2e8f0"></div>
      <div style="height:44px"></div>
    </div>
  </section>
  <section aria-label="bad-scroller-circle" style="margin:16px;border:1px solid #ccc;border-radius:14px;background:#fff">
    <div style="height:60px;overflow-y:auto">
      <div style="width:28px;height:28px;border-radius:14px;background:#e2e8f0"></div>
      <div style="height:80px"></div>
    </div>
  </section>
  <div role="dialog" aria-label="bad-fullscreen" style="position:fixed;inset:0;border-radius:18px;background:#fff;padding:16px">
    Fullscreen overlay with rounded corners
  </div>
</body></html>`;

async function setContext(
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
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test.describe('corner radii and spacing oracle', () => {
  test('[UIC-H8] catches double-framed, adjacent, non-concentric, flush-clip, and edge-flush defects', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.setContent(FIXTURE_PAGE);

    await expectNoTouchingRadii(page, 'clean-adjacent', {
      scope: page.getByRole('region', { name: 'clean-adjacent' }),
    });
    await expectNoTouchingRadii(page, 'clean-concentric', {
      scope: page.getByRole('region', { name: 'clean-concentric' }),
    });

    await expect(
      expectNoTouchingRadii(page, 'bad-double-frame', {
        scope: page.getByRole('region', { name: 'bad-double-frame' }),
      }),
    ).rejects.toThrow('[radii:double-frame]');

    await expect(
      expectNoTouchingRadii(page, 'bad-nested-framed-row', {
        scope: page.getByRole('region', { name: 'bad-nested-framed-row' }),
      }),
    ).rejects.toThrow('[radii:double-frame]');

    await expect(
      expectNoTouchingRadii(page, 'bad-adjacent', {
        scope: page.getByRole('region', { name: 'bad-adjacent' }),
      }),
    ).rejects.toThrow('[radii:adjacent]');

    await expect(
      expectNoTouchingRadii(page, 'bad-concentric', {
        scope: page.getByRole('region', { name: 'bad-concentric' }),
      }),
    ).rejects.toThrow('[radii:nested-equal]');

    await expect(
      expectNoTouchingRadii(page, 'bad-nested-flush', {
        scope: page.getByRole('region', { name: 'bad-nested-flush' }),
      }),
    ).rejects.toThrow('[radii:nested-flush]');

    // A circle cut by a scroll fold is only half scrolled into view; one at rest against the frame
    // inside a scroller is still a defect.
    await expectNoTouchingRadii(page, 'clean-scrolled-circle', {
      scope: page.getByRole('region', { name: 'clean-scrolled-circle' }),
    });
    await expect(
      expectNoTouchingRadii(page, 'bad-scroller-circle', {
        scope: page.getByRole('region', { name: 'bad-scroller-circle' }),
      }),
    ).rejects.toThrow('[radii:circle-padding]');

    await expect(
      expectNoTouchingRadii(page, 'bad-fullscreen', {
        scope: page.getByRole('dialog', { name: 'bad-fullscreen' }),
      }),
    ).rejects.toThrow('[radii:edge-flush]');
  });

  test('[UIC-H8] live channel pages, modals, and drawers keep clean radii at 320/768/1440 in light & dark', async ({
    page,
    channelsApi,
  }) => {
    const seeded = await seedStressProfile(channelsApi);
    const channelId = seeded.channel.id;
    const channelName = seeded.channel.name;

    await openChannelDetail(page, channelId, channelName);

    for (const scheme of SCHEMES) {
      for (const viewport of VIEWPORTS) {
        await setContext(page, viewport, scheme);
        await expectNoTouchingRadii(
          page,
          `channel-detail ${viewport.width}x${viewport.height} ${scheme}`,
        );
      }
    }

    // Check Edit channel modal (rest + expanded attribute row revealing Kind + key Box) across viewports.
    await setContext(page, VIEWPORTS[1], 'light');
    await openEditChannelModal(page);
    const editChannelDialog = page.getByRole('dialog');
    for (const viewport of VIEWPORTS) {
      await setContext(page, viewport, viewport.width === 320 ? 'dark' : 'light');
      await expectNoTouchingRadii(
        page,
        `edit-channel-modal-rest ${viewport.width}x${viewport.height}`,
        { scope: editChannelDialog },
      );
    }

    const firstRow = editChannelDialog.getByTestId(TID.attributeRow).first();
    await firstRow.getByRole('textbox').first().click();
    await expect(firstRow).toHaveAttribute('data-expanded', 'true');
    for (const viewport of VIEWPORTS) {
      await setContext(page, viewport, viewport.width === 768 ? 'dark' : 'light');
      await expectNoTouchingRadii(
        page,
        `edit-channel-modal-expanded ${viewport.width}x${viewport.height}`,
        { scope: editChannelDialog },
      );
    }
    await editChannelDialog
      .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
      .click();

    // Check Production plan drawer + Edit output checks modal + Channels list.
    await setContext(page, VIEWPORTS[2], 'light');
    await expandStep(page, 'Script', 0);
    const scriptStep = stepRow(page, 'script');
    await scriptStep
      .getByRole('button', { name: /^Edit brief and checks/i })
      .first()
      .click();
    const checksDialog = page.getByRole('dialog');
    await expect(checksDialog).toBeVisible();
    await expectNoTouchingRadii(page, 'edit-checks-modal 1440x900 light', { scope: checksDialog });
    await setContext(page, VIEWPORTS[0], 'dark');
    await expectNoTouchingRadii(page, 'edit-checks-modal 320x640 dark', { scope: checksDialog });
    await checksDialog
      .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
      .click();

    const guideTrigger = page.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await guideTrigger.click();
    const drawer = page.getByRole(planGuideDrawer.role, { name: planGuideDrawer.name });
    await expect(drawer).toBeVisible();
    await expectNoTouchingRadii(page, 'plan-guide-drawer 320x640 dark', { scope: drawer });
    await drawer
      .getByRole(UI.closeExplanationButton.role, { name: UI.closeExplanationButton.name })
      .click();

    await page.goto('/channels');
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { name: UI.channelsPageHeading.name }),
    ).toBeVisible();
    for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
      await setContext(page, viewport, 'light');
      await expectNoTouchingRadii(page, `channels-list ${viewport.width}x${viewport.height} light`);
    }
  });

  test('[UIC-H8] live series, playbook, and jobs pages keep clean radii at 320/768/1440', async ({
    page,
    channelsApi,
  }) => {
    const seeded = await seedStressProfile(channelsApi);
    await resetPlaybook();
    const moveSeed = await seedPlaybookStressProfile(page.request);

    await page.goto(`/channels/${seeded.channel.id}/series`);
    await expect(
      page.getByRole(UI.seriesListHeading.role, { name: UI.seriesListHeading.name }),
    ).toBeVisible();
    for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
      await setContext(page, viewport, viewport.width === 320 ? 'dark' : 'light');
      await expectNoTouchingRadii(page, `series-list ${viewport.width}x${viewport.height}`);
    }

    await page.goto('/playbook');
    await expect(
      page.getByRole(UI.playbookHeading.role, { name: UI.playbookHeading.name }),
    ).toBeVisible();
    await setContext(page, VIEWPORTS[0], 'light');
    await expectNoTouchingRadii(page, 'playbook-list 320x640 light');

    await page.goto(`/playbook/${moveSeed.primaryMove.id}`);
    await expect(
      page.getByRole('heading', { level: 1, name: moveSeed.primaryMove.name }),
    ).toBeVisible();
    await setContext(page, VIEWPORTS[2], 'light');
    await expectNoTouchingRadii(page, 'playbook-detail 1440x900 light');

    await page.goto('/jobs');
    await expect(page.getByRole('heading', { level: 1, name: 'New job' })).toBeVisible();
    await setContext(page, VIEWPORTS[1], 'dark');
    await expectNoTouchingRadii(page, 'jobs-list 768x1024 dark');
  });
});
