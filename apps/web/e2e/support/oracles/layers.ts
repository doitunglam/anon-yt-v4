import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID, UI } from '../../../src/shared/ui/lib/test-ids.js';
import type { InputMode } from '../contexts.js';
import { expectReflow } from './layout.js';

/**
 * Floating-layer quality oracles (`docs/testing-guide.md` §11): open layers inside the viewport,
 * hover persistence & touch pinning (WCAG 2.2 SC 1.4.13), and in-page anchor resolution.
 */

/** Wait for finite drawer entrance animations before checking settled geometry. */
export async function waitForLayerEntrance(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')];
    const animations = dialogs.flatMap((dialog) => dialog.getAnimations({ subtree: true }));
    await Promise.all(
      animations
        .filter(
          (animation) =>
            animation.playState === 'running' &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime),
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
}

/**
 * 4. Open floating layers inside viewport (`[UIC-B4]` `[UIC-A6]`): every visible open `Modal`,
 * `Popover`, `HoverCard`, `Menu`, `Tooltip`, or `Drawer` dropdown fits within `[0, innerWidth]`
 * and `[0, innerHeight]`.
 */
export async function expectLayersInViewport(page: Page, label: string): Promise<void> {
  await waitForLayerEntrance(page);
  const layerSelectors = [
    '[role="dialog"]',
    '[role="menu"]',
    '[role="tooltip"]',
    `[data-testid="${TID.channelCardPreview}"]`,
    `[data-testid="${TID.statusRefusalPopover}"]`,
    `[data-testid="${TID.infoTipPopover}"]`,
  ].join(', ');

  const failures = await page.evaluate((selector) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const out: string[] = [];
    const seen = new Set<Element>();

    for (const el of document.querySelectorAll(selector)) {
      if (seen.has(el)) continue;
      seen.add(el);
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const id =
        el.getAttribute('data-testid') ??
        el.getAttribute('aria-label') ??
        el.getAttribute('role') ??
        'layer';

      if (rect.left < -1 || rect.right > vw + 1) {
        out.push(
          `layer "${id}" overflows horizontally (left=${Math.round(rect.left)}, right=${Math.round(rect.right)}, vw=${vw})`,
        );
      }
      if (rect.top < -1 || rect.bottom > vh + 1) {
        out.push(
          `layer "${id}" overflows vertically (top=${Math.round(rect.top)}, bottom=${Math.round(rect.bottom)}, vh=${vh})`,
        );
      }
    }
    return out;
  }, layerSelectors);

  expect(
    failures,
    `[oracle:expectLayersInViewport] ${label}: open floating layer(s) outside viewport:\n${failures.join('\n')}`,
  ).toEqual([]);
}

/**
 * 5. Hover persistence & touch pinning (`[UIC-E6]`, WCAG 2.2 SC 1.4.13):
 * - `mouse`: hovering trigger opens dropdown; moving pointer from trigger onto dropdown keeps it
 *   open past the hover close delay; `Escape` closes it.
 * - `touch`: tapping trigger pins the dropdown open (synthetic mouseleave does not dismiss it);
 *   `Escape` or outside tap closes it.
 * - `keyboard`: focusing trigger opens dropdown; `Escape` closes it and keeps focus on trigger.
 */
export async function expectHoverLayerPersists(
  page: Page,
  options: {
    trigger: Locator;
    dropdown: Locator;
    input: InputMode;
    label: string;
    /** Whether a touch tap is expected to pin this dropdown (true for Popover-backed badges). */
    supportsTouchPin?: boolean;
  },
): Promise<void> {
  const { trigger, dropdown, input, label, supportsTouchPin = true } = options;

  await expect(
    trigger,
    `[oracle:expectHoverLayerPersists] ${label}: trigger not visible`,
  ).toBeVisible();

  if (input === 'mouse') {
    await trigger.hover();
    await expect(
      dropdown,
      `[oracle:expectHoverLayerPersists] ${label}: dropdown did not open on mouse hover`,
    ).toBeVisible();
    await expectLayersInViewport(page, `${label} (hover open)`);
    await expectReflow(page, `${label} (hover open)`);

    const tBox = await trigger.boundingBox();
    const dBox = await dropdown.boundingBox();
    expect(tBox, `[oracle:expectHoverLayerPersists] ${label}: trigger has no box`).not.toBeNull();
    expect(dBox, `[oracle:expectHoverLayerPersists] ${label}: dropdown has no box`).not.toBeNull();

    await page.mouse.move(tBox!.x + tBox!.width / 2, tBox!.y + tBox!.height / 2);
    await page.mouse.move(dBox!.x + dBox!.width / 2, dBox!.y + dBox!.height / 2, { steps: 6 });
    await page.waitForTimeout(250);
    await expect(
      dropdown,
      `[oracle:expectHoverLayerPersists] ${label}: dropdown closed when pointer moved from trigger onto dropdown`,
    ).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(
      dropdown,
      `[oracle:expectHoverLayerPersists] ${label}: Escape did not dismiss hovered dropdown`,
    ).toBeHidden();
    return;
  }

  if (input === 'touch') {
    if (!supportsTouchPin) return;
    await trigger.tap();
    await expect(
      dropdown,
      `[oracle:expectHoverLayerPersists] ${label}: dropdown did not open on touch tap`,
    ).toBeVisible();
    await page.waitForTimeout(250);
    await expect(
      dropdown,
      `[oracle:expectHoverLayerPersists] ${label}: touch tap did not pin dropdown (dismissed after synthetic mouseleave)`,
    ).toBeVisible();
    await expectLayersInViewport(page, `${label} (touch pinned)`);
    await expectReflow(page, `${label} (touch pinned)`);

    await page.keyboard.press('Escape');
    await expect(
      dropdown,
      `[oracle:expectHoverLayerPersists] ${label}: Escape did not dismiss touch-pinned dropdown`,
    ).toBeHidden();
    return;
  }

  await trigger.focus();
  await expect(
    dropdown,
    `[oracle:expectHoverLayerPersists] ${label}: dropdown did not open on keyboard focus`,
  ).toBeVisible();
  await expectLayersInViewport(page, `${label} (focus open)`);
  await expectReflow(page, `${label} (focus open)`);
  await page.keyboard.press('Escape');
  await expect(
    dropdown,
    `[oracle:expectHoverLayerPersists] ${label}: Escape did not dismiss focused dropdown`,
  ).toBeHidden();
  await expect(
    trigger,
    `[oracle:expectHoverLayerPersists] ${label}: focus was lost from trigger after Escape`,
  ).toBeFocused();
}

/**
 * 6. In-page anchors resolve (`[UIC-B4]` `[UIC-G2]`): every visible in-page anchor (`href="#..."`)
 * resolves to a visible target element via `document.getElementById(id)`.
 */
export async function expectAnchorsResolve(page: Page, label: string): Promise<void> {
  const broken = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('[href^="#"]')) {
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const href = el.getAttribute('href') ?? '';
      if (href.length <= 1) continue;
      const targetId = href.slice(1);
      const target = document.getElementById(targetId);
      if (!target) {
        out.push(`anchor "${(el.textContent ?? '').trim()}" points to missing #${targetId}`);
        continue;
      }
      const tRect = target.getBoundingClientRect();
      if (tRect.width <= 0 || tRect.height <= 0) {
        out.push(`anchor "${(el.textContent ?? '').trim()}" points to hidden #${targetId}`);
      }
    }
    return out;
  });

  expect(
    broken,
    `[oracle:expectAnchorsResolve] ${label}: unresolved in-page anchor(s):\n${broken.join('\n')}`,
  ).toEqual([]);
}

/**
 * 20. Modal footer actions stay visible without scrolling (`[UIC-A6]`, `docs/ui-guide.md` §3/§4):
 * When any `EditorModal` (`[role="dialog"]`) is open — including on desktop viewports in `stress`
 * and conflict states — its footer action buttons (`Cancel`, `Save changes`, `Save fields`,
 * `Save new output`, `Create channel`, `Discard changes`, `Keep editing`) remain completely inside
 * the dialog's visible scrollport and the viewport without scrolling the page or dialog.
 */
export async function expectModalFooterVisible(page: Page, label: string): Promise<void> {
  await waitForLayerEntrance(page);
  const footerActionNames = [
    UI.cancelModalButton.name,
    UI.saveChannelChangesButton.name,
    UI.saveFieldsButton.name,
    UI.saveNewOutputButton.name,
    UI.createChannelButton.name,
    UI.discardChangesButton.name,
    UI.keepEditingButton.name,
  ];

  const issues = await page.evaluate((actionNames) => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return [];
    const dcs = window.getComputedStyle(dialog);
    if (dcs.display === 'none' || dcs.visibility === 'hidden') return [];
    const dRect = dialog.getBoundingClientRect();
    if (dRect.width <= 0 || dRect.height <= 0) return [];

    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const allowed = new Set<string>(actionNames);
    const problems: string[] = [];

    if (dialog.getAttribute('data-testid') === 'modal-viewport-root') {
      if (
        vw < 768 &&
        (dRect.top <= 0 || Math.abs(dRect.bottom - vh) > 1 || Math.abs(dRect.width - vw) > 1)
      ) {
        problems.push('phone drawer must be full-width at the bottom with a visible page gap');
      }
      if (
        vw >= 768 &&
        (Math.abs(dRect.top) > 1 ||
          Math.abs(dRect.right - vw) > 1 ||
          Math.abs(dRect.bottom - vh) > 1)
      ) {
        problems.push('desktop drawer must fill the height at the right edge');
      }
      const scan = document.createTreeWalker(dialog, NodeFilter.SHOW_ELEMENT);
      let item = scan.nextNode();
      while (item) {
        const element = item as HTMLElement;
        item = scan.nextNode();
        const css = getComputedStyle(element);
        if (
          !['auto', 'scroll'].includes(css.overflowY) ||
          element.scrollHeight <= element.clientHeight
        )
          continue;
        const actions = [...dialog.querySelectorAll('[type="submit"]')];
        const close = [...dialog.querySelectorAll('[aria-label]')].find((el) =>
          el.getAttribute('aria-label')?.startsWith('Close '),
        );
        const tracked = [...actions, ...(close ? [close] : [])];
        const before = tracked.map((el) => el.getBoundingClientRect().top);
        const previous = element.scrollTop;
        element.scrollTop = element.scrollHeight;
        const after = tracked.map((el) => el.getBoundingClientRect().top);
        element.scrollTop = previous;
        if (after.some((top, index) => Math.abs(top - before[index]!) > 1))
          problems.push('drawer header or footer moves when its body scrolls');
      }
    }

    const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const el = node as HTMLElement;
      node = walker.nextNode();
      if (el.tagName !== 'BUTTON' && el.getAttribute('role') !== 'button') continue;
      const text = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
      const isSubmit = el.getAttribute('type') === 'submit';
      if (!allowed.has(text) && !isSubmit) continue;

      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;

      if (r.top < dRect.top - 1 || r.bottom > dRect.bottom + 1) {
        problems.push(
          `modal footer action "${text}" (top=${Math.round(r.top)}..bottom=${Math.round(r.bottom)}) falls outside visible dialog rect (${Math.round(dRect.top)}..${Math.round(dRect.bottom)}) without scrolling`,
        );
      } else if (r.top < -1 || r.bottom > vh + 1 || r.left < -1 || r.right > vw + 1) {
        problems.push(
          `modal footer action "${text}" (${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)}) is outside viewport (${vw}x${vh})`,
        );
      }
    }
    return problems;
  }, footerActionNames);

  expect(
    issues,
    `[oracle:expectModalFooterVisible] ${label}: modal footer action(s) not visible without scrolling:\n${issues.join('\n')}`,
  ).toEqual([]);
}
