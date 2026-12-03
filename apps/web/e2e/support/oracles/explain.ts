import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID, UI } from '../../../src/shared/ui/lib/test-ids.js';
import { expectLayersInViewport } from './layers.js';

/**
 * Consequence-explanation quality oracle (`docs/testing-guide.md` §11): consequence tooltips and
 * `(i)` InfoTip popovers open on hover and keyboard focus and stay inside the viewport
 * (`RULE-explain`).
 */

export interface ExplainTooltipsOracleOptions {
  /** Verify `(i)` `InfoTip` popovers present on the page (default `true`). */
  includeInfoTips?: boolean;
  /** Verify `Toggle colour scheme` tooltip in the header (default `true`). */
  includeColorSchemeToggle?: boolean;
}

/**
 * 15. Consequence tooltips and `(i)` InfoTip popovers (`[UIC-H4]`, `REQ-channel-035.S1`,
 * `RULE-explain`):
 * - Every registry-listed tooltip trigger present on the page opens a `role="tooltip"` inside the
 *   viewport on **both** hover AND keyboard focus, with non-empty consequence text distinct from
 *   the control's visible label, and closes on `Escape`.
 * - Every `(i)` `InfoTip` trigger opens `TID.infoTipPopover` inside the viewport with non-empty
 *   explanation text and closes on `Escape`, returning focus to the trigger.
 */
export async function expectExplainTooltips(
  page: Page,
  label: string,
  options: ExplainTooltipsOracleOptions = {},
): Promise<void> {
  const { includeInfoTips = true, includeColorSchemeToggle = true } = options;

  const verifyTooltipTrigger = async (
    name: string,
    hoverTarget: Locator,
    focusTarget: Locator,
    visibleLabel: string,
    expectedPattern?: RegExp,
  ) => {
    const tooltip = page.getByRole(UI.tooltipPopup.role).first();

    // 1. Hover opens tooltip after openDelay={350}
    await hoverTarget.scrollIntoViewIfNeeded();
    await page.mouse.move(1, 1);
    await hoverTarget.hover();
    await expect(
      tooltip,
      `[oracle:expectExplainTooltips] ${label} :: ${name} did not open role="tooltip" on hover`,
    ).toBeVisible({ timeout: 2500 });
    const hoverText = ((await tooltip.innerText()) ?? '').trim();
    expect(
      hoverText.length,
      `[oracle:expectExplainTooltips] ${label} :: ${name} hover tooltip is empty`,
    ).toBeGreaterThan(0);
    if (visibleLabel.length > 0) {
      expect(
        hoverText.toLowerCase(),
        `[oracle:expectExplainTooltips] ${label} :: ${name} tooltip repeats visible label "${visibleLabel}" verbatim`,
      ).not.toBe(visibleLabel.toLowerCase());
    }
    if (expectedPattern) {
      expect(
        hoverText,
        `[oracle:expectExplainTooltips] ${label} :: ${name} tooltip copy mismatch`,
      ).toMatch(expectedPattern);
    }
    await expectLayersInViewport(page, `${label} :: ${name} hover tooltip`);
    await page.keyboard.press('Escape');
    await page.mouse.move(1, 1);
    await expect(tooltip).toBeHidden();

    // 2. Keyboard focus opens tooltip
    await focusTarget.focus();
    await expect(
      tooltip,
      `[oracle:expectExplainTooltips] ${label} :: ${name} did not open role="tooltip" on keyboard focus`,
    ).toBeVisible({ timeout: 2500 });
    const focusText = ((await tooltip.innerText()) ?? '').trim();
    expect(
      focusText.length,
      `[oracle:expectExplainTooltips] ${label} :: ${name} focus tooltip is empty`,
    ).toBeGreaterThan(0);
    await expectLayersInViewport(page, `${label} :: ${name} focus tooltip`);
    if (name === 'colorSchemeToggle') {
      const overlaps = await page.evaluate(() => {
        const tip = document.querySelector('[role="tooltip"]');
        if (!tip) return [] as string[];
        const tr = tip.getBoundingClientRect();
        if (tr.width <= 0 || tr.height <= 0) return [] as string[];

        // Locate fixed AppShell.Header to exclude header controls themselves.
        let header: HTMLElement | null = null;
        const hw = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        let hn = hw.nextNode();
        while (hn) {
          const el = hn as HTMLElement;
          hn = hw.nextNode();
          if (el.tagName === 'HEADER' && !el.closest('[role="dialog"]')) {
            const cs = window.getComputedStyle(el);
            if (cs.position === 'fixed' || cs.position === 'sticky') {
              header = el;
              break;
            }
          }
        }

        const hits: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          const el = n as HTMLElement;
          n = walker.nextNode();
          if (el.tagName !== 'BUTTON' && el.getAttribute('role') !== 'button') continue;
          if (header && header.contains(el)) continue;
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (
            tr.right > r.left + 1 &&
            tr.left < r.right - 1 &&
            tr.bottom > r.top + 1 &&
            tr.top < r.bottom - 1
          ) {
            const btnText = (el.getAttribute('aria-label') || el.textContent || 'button').trim();
            hits.push(
              `header tooltip overlaps page button "${btnText}" (${Math.round(tr.left)},${Math.round(tr.top)}..${Math.round(tr.right)},${Math.round(tr.bottom)} vs ${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)})`,
            );
          }
        }
        return hits;
      });
      expect(
        overlaps,
        `[oracle:expectExplainTooltips] ${label} :: ${name}: ${overlaps.join('; ')}`,
      ).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
    await focusTarget.blur();
  };

  if (includeColorSchemeToggle) {
    const toggle = page.getByRole(UI.colorSchemeToggle.role, { name: UI.colorSchemeToggle.name });
    if ((await toggle.count()) > 0 && (await toggle.first().isVisible())) {
      await verifyTooltipTrigger(
        'colorSchemeToggle',
        toggle.first(),
        toggle.first(),
        '',
        /switch light \/ dark/i,
      );
    }
  }

  const isDetailPage =
    (await page.getByTestId(TID.channelHeaderMeta).count()) > 0 ||
    (await page
      .getByRole(UI.outputPlanSectionHeading.role, { name: UI.outputPlanSectionHeading.name })
      .count()) > 0;

  if (isDetailPage) {
    // Header overflow menu icon trigger
    const moreBtn = page.getByRole(UI.moreChannelActionsButton.role, {
      name: UI.moreChannelActionsButton.name,
    });
    await expect(
      moreBtn,
      `[oracle:expectExplainTooltips] ${label}: More channel actions button missing`,
    ).toBeVisible();
    await verifyTooltipTrigger('moreChannelActions', moreBtn, moreBtn, '', /more actions/i);

    // Salvage sentence SegmentedControl options
    for (const salvageLabel of ['AI repairs it', 'I fix it'] as const) {
      const radioId = UI.salvageOptionRadio(salvageLabel);
      const radio = page.getByRole(radioId.role, { name: radioId.name }).first();
      await expect(
        radio,
        `[oracle:expectExplainTooltips] ${label}: salvage option "${salvageLabel}" missing`,
      ).toBeAttached();
      const visibleOption = page.getByText(salvageLabel, { exact: true }).first();
      await verifyTooltipTrigger(`salvage:${salvageLabel}`, visibleOption, radio, salvageLabel);
    }

    // First step gate SegmentedControl options
    const firstStep = page.getByTestId(TID.stepTimelineItem('topic'));
    if ((await firstStep.count()) > 0) {
      for (const gateLabel of ['Pause for me', 'Keep going'] as const) {
        const radioId = UI.stepGateRadio(gateLabel);
        const radio = firstStep.getByRole(radioId.role, { name: radioId.name }).first();
        await expect(
          radio,
          `[oracle:expectExplainTooltips] ${label}: step gate option "${gateLabel}" missing`,
        ).toBeAttached();
        const visibleOption = firstStep.getByText(gateLabel, { exact: true }).first();
        await verifyTooltipTrigger(`stepGate:${gateLabel}`, visibleOption, radio, gateLabel);
      }
    }

    // First output row drag handle & interactive ActorChip
    const firstOutput = page.getByTestId(TID.outputItem).first();
    if ((await firstOutput.count()) > 0 && (await firstOutput.isVisible())) {
      const outputName = (await firstOutput.getByTestId(TID.outputItemName).innerText()).trim();
      const dragId = UI.dragOutputHandle(outputName);
      const dragHandle = firstOutput.getByRole(dragId.role, { name: dragId.name });
      await expect(dragHandle).toBeVisible();
      await verifyTooltipTrigger(
        `dragHandle:${outputName}`,
        dragHandle,
        dragHandle,
        '',
        /drag to change|production|produced/i,
      );

      const actorChip = firstOutput.getByTestId(TID.actorChip).first();
      await expect(
        actorChip,
        `[oracle:expectExplainTooltips] ${label}: ActorChip missing in output row "${outputName}"`,
      ).toBeVisible();
      const chipLabel = (await actorChip.innerText()).trim();
      await verifyTooltipTrigger(
        `actorChip:${outputName}`,
        actorChip,
        actorChip,
        chipLabel,
        /sign off/i,
      );
    }

    if (includeInfoTips) {
      const checkInfoTip = async (trigger: Locator, tipName: string) => {
        await expect(
          trigger,
          `[oracle:expectExplainTooltips] ${label}: InfoTip trigger "${tipName}" not visible`,
        ).toBeVisible();
        await trigger.scrollIntoViewIfNeeded();
        await trigger.click();
        const popover = page.getByTestId(TID.infoTipPopover);
        await expect(
          popover,
          `[oracle:expectExplainTooltips] ${label}: InfoTip "${tipName}" popover did not open`,
        ).toBeVisible();
        expect(((await popover.innerText()) ?? '').trim().length).toBeGreaterThan(0);
        await expectLayersInViewport(page, `${label} :: InfoTip ${tipName}`);
        await page.keyboard.press('Escape');
        await expect(popover).toBeHidden();
        await expect(trigger).toBeFocused();
      };

      await checkInfoTip(
        page.getByRole(UI.productionPlanInfoButton.role, {
          name: UI.productionPlanInfoButton.name,
        }),
        'Production plan',
      );
      await checkInfoTip(
        page.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
          name: UI.seriesEpisodeFieldsInfoButton.name,
        }),
        'Asked for each series and episode',
      );

      const firstProfileField = page.getByTestId(TID.profileFieldItem).first();
      if ((await firstProfileField.count()) > 0 && (await firstProfileField.isVisible())) {
        const infoBtn = firstProfileField.getByRole('button', { name: /^About / }).first();
        await checkInfoTip(infoBtn, 'profile field');
      }
    }
  }
}
