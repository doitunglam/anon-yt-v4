import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../src/shared/ui/test-ids.js';
import type { ContextSpec, InputMode } from './contexts.js';
import { formatContext, isBelowSm } from './contexts.js';

/**
 * Reusable UI quality oracles (`specs/changes/channel/test-list.md`).
 *
 * Designed to run in EVERY reachable state of every interactive component (not just page at rest).
 * Every oracle locates elements strictly through ARIA roles, registered `TID.*` values, or DOM
 * TreeWalker / attribute inspection — never CSS classes, id selectors, positional pseudo-classes,
 * or bare tag selectors (`scripts/spec-coverage.mjs`).
 */

const WCAG22AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** 1. Document reflow (`[UIC-B4]`): zero horizontal scroll at any viewport width. */
export async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `[oracle:reflow] ${label}: documentElement.scrollWidth (${metrics.scrollWidth}px) exceeds innerWidth (${metrics.innerWidth}px)`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

/**
 * 2. No clipped text (`[UIC-B3]` `[UIC-B4]`): every visible text-bearing element fits inside its
 * own box (`scrollWidth <= clientWidth + 2`) and inside the viewport & enclosing card/dialog,
 * unless intentionally clamped (`-webkit-line-clamp` or `text-overflow: ellipsis`) or explicitly
 * horizontally scrollable (`overflow-x: auto|scroll`).
 */
export async function assertNoClippedText(page: Page, label: string): Promise<void> {
  const cardTestId = TID.sectionCard;
  const channelCardTestId = TID.channelCard;

  const issues = await page.evaluate(
    ({ sectionCardId, chCardId }) => {
      const vw = window.innerWidth;
      const problems: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);

      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();

        // Skip hidden / zero-size / visually-hidden elements and form inputs/selects.
        const tag = el.tagName;
        if (
          tag === 'SCRIPT' ||
          tag === 'STYLE' ||
          tag === 'SVG' ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'OPTION'
        ) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;

        const cs = window.getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        // Skip visually-hidden screen-reader helpers (1px clipped boxes).
        if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath.includes('inset(50%)')) continue;

        // Only inspect elements that directly carry visible text nodes.
        let hasDirectText = false;
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0) {
            hasDirectText = true;
            break;
          }
        }
        if (!hasDirectText) continue;

        // Intentionally clamped or scrollable containers are exempt from internal scrollWidth check.
        const intentionallyClamped =
          (cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '0') ||
          cs.textOverflow === 'ellipsis';
        const scrollableX = cs.overflowX === 'auto' || cs.overflowX === 'scroll';

        const snippet = (el.textContent ?? '').trim().slice(0, 60);

        if (!intentionallyClamped && !scrollableX && el.clientWidth > 0) {
          if (el.scrollWidth > el.clientWidth + 2) {
            problems.push(
              `clipped text "${snippet}" (scrollWidth=${el.scrollWidth}px > clientWidth=${el.clientWidth}px)`,
            );
          }
        }

        // Check viewport escape (only when the element is horizontally visible on screen).
        if (rect.left < -2 || rect.right > vw + 2) {
          problems.push(
            `text escapes viewport "${snippet}" (left=${Math.round(rect.left)}, right=${Math.round(rect.right)}, vw=${vw})`,
          );
        }

        // Check enclosing card or dialog horizontal containment.
        const container = el.closest(
          `[data-testid="${sectionCardId}"], [data-testid="${chCardId}"], [role="dialog"]`,
        );
        if (container) {
          const cRect = container.getBoundingClientRect();
          if (cRect.width > 0 && rect.right > cRect.right + 2) {
            problems.push(
              `text escapes container "${snippet}" (textRight=${Math.round(rect.right)} > containerRight=${Math.round(cRect.right)})`,
            );
          }
        }
      }
      return problems;
    },
    { sectionCardId: cardTestId, chCardId: channelCardTestId },
  );

  expect(
    issues,
    `[oracle:no-clipped-text] ${label}: found ${issues.length} clipped/escaping text issue(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * 3. Mobile touch targets (`[UIC-B7]`): on viewports below `sm` (`< 768px`), every visible
 * interactive control has bounding-box height >= 44px AND width >= 44px.
 */
export async function assertTouchTargetsAtLeast44px(page: Page, label: string): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport || !isBelowSm(viewport)) return;

  const roles: Array<'button' | 'link' | 'combobox' | 'textbox' | 'tab' | 'menuitem'> = [
    'button',
    'link',
    'combobox',
    'textbox',
    'tab',
    'menuitem',
  ];

  const failures: string[] = [];

  for (const role of roles) {
    const locator = page.getByRole(role);
    const count = await locator.count();
    for (let i = 0; i < count; i += 1) {
      const control = locator.nth(i);
      if (!(await control.isVisible())) continue;
      const box = await control.boundingBox();
      const name = await control.evaluate((el) => {
        const aria = el.getAttribute('aria-label')?.trim() ?? '';
        const text = el.textContent?.trim() ?? '';
        return (aria || text || el.getAttribute('data-testid') || 'unnamed').slice(0, 50);
      });
      if (!box) {
        failures.push(`${role} "${name}" has no bounding box`);
        continue;
      }
      // Allow 0.5px subpixel rounding (e.g. 43.9px from rem calculation).
      if (box.height < 43.5 || box.width < 43.5) {
        failures.push(
          `${role} "${name}" is ${Math.round(box.width)}x${Math.round(box.height)}px (must be >= 44x44px below sm)`,
        );
      }
    }
  }

  expect(
    failures,
    `[oracle:touch-targets] ${label}: undersized controls below sm:\n${failures.join('\n')}`,
  ).toEqual([]);
}

/**
 * 4. Open floating layers inside viewport (`[UIC-B4]` `[UIC-A6]`): every visible open `Modal`,
 * `Popover`, `HoverCard`, `Menu`, `Tooltip`, or `Drawer` dropdown fits horizontally within
 * `[0, innerWidth]` and vertically within `[0, innerHeight]`.
 */
export async function assertOpenLayersInsideViewport(page: Page, label: string): Promise<void> {
  const layerSelectors = [
    '[role="dialog"]',
    '[role="menu"]',
    '[role="tooltip"]',
    `[data-testid="${TID.channelCardPreview}"]`,
    `[data-testid="${TID.statusRefusalPopover}"]`,
    `[data-testid="${TID.outputDetailsPopover}"]`,
    `[data-testid="${TID.customFieldLevelPopover}"]`,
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
    `[oracle:layer-viewport] ${label}: open floating layer(s) outside viewport:\n${failures.join('\n')}`,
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
export async function assertHoverLayerPersistsAndTouchPins(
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

  await expect(trigger, `[oracle:wcag-1.4.13] ${label}: trigger not visible`).toBeVisible();

  if (input === 'mouse') {
    await trigger.hover();
    await expect(
      dropdown,
      `[oracle:wcag-1.4.13] ${label}: dropdown did not open on mouse hover`,
    ).toBeVisible();
    await assertOpenLayersInsideViewport(page, `${label} (hover open)`);
    await assertNoHorizontalOverflow(page, `${label} (hover open)`);

    // Move pointer smoothly from trigger onto dropdown to verify hoverability (WCAG 1.4.13).
    const tBox = await trigger.boundingBox();
    const dBox = await dropdown.boundingBox();
    expect(tBox, `[oracle:wcag-1.4.13] ${label}: trigger has no box`).not.toBeNull();
    expect(dBox, `[oracle:wcag-1.4.13] ${label}: dropdown has no box`).not.toBeNull();

    // Move across the gap between trigger and dropdown in steps, then dwell past the 150ms delay.
    await page.mouse.move(tBox!.x + tBox!.width / 2, tBox!.y + tBox!.height / 2);
    await page.mouse.move(dBox!.x + dBox!.width / 2, dBox!.y + dBox!.height / 2, { steps: 6 });
    await page.waitForTimeout(250);
    await expect(
      dropdown,
      `[oracle:wcag-1.4.13] ${label}: dropdown closed when pointer moved from trigger onto dropdown`,
    ).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(
      dropdown,
      `[oracle:wcag-1.4.13] ${label}: Escape did not dismiss hovered dropdown`,
    ).toBeHidden();
    return;
  }

  if (input === 'touch') {
    if (!supportsTouchPin) return;
    await trigger.tap();
    await expect(
      dropdown,
      `[oracle:wcag-1.4.13] ${label}: dropdown did not open on touch tap`,
    ).toBeVisible();
    // Wait past any synthetic mouseleave / close delay to confirm the panel stays pinned.
    await page.waitForTimeout(250);
    await expect(
      dropdown,
      `[oracle:wcag-1.4.13] ${label}: touch tap did not pin dropdown (dismissed after synthetic mouseleave)`,
    ).toBeVisible();
    await assertOpenLayersInsideViewport(page, `${label} (touch pinned)`);
    await assertNoHorizontalOverflow(page, `${label} (touch pinned)`);

    await page.keyboard.press('Escape');
    await expect(
      dropdown,
      `[oracle:wcag-1.4.13] ${label}: Escape did not dismiss touch-pinned dropdown`,
    ).toBeHidden();
    return;
  }

  // Keyboard mode: focus opens, Escape closes and keeps focus on trigger.
  await trigger.focus();
  await expect(
    dropdown,
    `[oracle:wcag-1.4.13] ${label}: dropdown did not open on keyboard focus`,
  ).toBeVisible();
  await assertOpenLayersInsideViewport(page, `${label} (focus open)`);
  await assertNoHorizontalOverflow(page, `${label} (focus open)`);
  await page.keyboard.press('Escape');
  await expect(
    dropdown,
    `[oracle:wcag-1.4.13] ${label}: Escape did not dismiss focused dropdown`,
  ).toBeHidden();
  await expect(
    trigger,
    `[oracle:wcag-1.4.13] ${label}: focus was lost from trigger after Escape`,
  ).toBeFocused();
}

/**
 * 6. In-page anchors resolve (`[UIC-B4]` `[UIC-G2]`): every visible in-page anchor (`href="#..."`)
 * resolves to a visible target element via `document.getElementById(id)`.
 */
export async function assertInPageAnchorsResolve(page: Page, label: string): Promise<void> {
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
    `[oracle:in-page-anchors] ${label}: unresolved in-page anchor(s):\n${broken.join('\n')}`,
  ).toEqual([]);
}

/**
 * 7. Toasts never intersect an open dialog's controls (`[UIC-C4]` `[UIC-A6]`): when a `Modal`
 * (`[role="dialog"]`) and at least one toast (`TID.toastItem`) are both visible, no toast box may
 * overlap any visible interactive control inside the dialog.
 */
export async function assertToastsClearOfDialogControls(page: Page, label: string): Promise<void> {
  const dialog = page.getByRole('dialog').first();
  if ((await dialog.count()) === 0 || !(await dialog.isVisible())) return;

  const toasts = page.getByTestId(TID.toastItem);
  const toastCount = await toasts.count();
  if (toastCount === 0) return;

  const overlaps = await page.evaluate((toastTestId) => {
    const openDialog = document.querySelector('[role="dialog"]');
    if (!openDialog) return [];

    const visibleToasts = [...document.querySelectorAll(`[data-testid="${toastTestId}"]`)]
      .map((el) => ({
        text: (el.textContent ?? '').trim().slice(0, 40),
        rect: el.getBoundingClientRect(),
      }))
      .filter((t) => t.rect.width > 0 && t.rect.height > 0);
    if (visibleToasts.length === 0) return [];

    const controlSelector =
      '[role="button"], [role="textbox"], [role="combobox"], [role="tab"], [type="submit"], [type="button"], [href]';
    const controls = [...openDialog.querySelectorAll(controlSelector)];
    // Also inspect native buttons/inputs/selects/textareas via TreeWalker (no bare-tag querySelector).
    const walker = document.createTreeWalker(openDialog, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    const seen = new Set<Element>(controls);
    while (node) {
      const el = node as HTMLElement;
      node = walker.nextNode();
      if (
        el.tagName === 'BUTTON' ||
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT'
      ) {
        if (!seen.has(el)) {
          seen.add(el);
          controls.push(el);
        }
      }
    }

    const collisions: string[] = [];
    for (const ctrl of controls) {
      const cs = window.getComputedStyle(ctrl);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const cRect = ctrl.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) continue;

      const ctrlName =
        ctrl.getAttribute('aria-label')?.trim() ||
        (ctrl.textContent ?? '').trim().slice(0, 40) ||
        ctrl.tagName.toLowerCase();

      for (const toast of visibleToasts) {
        const t = toast.rect;
        const intersects =
          t.right > cRect.left + 1 &&
          t.left < cRect.right - 1 &&
          t.bottom > cRect.top + 1 &&
          t.top < cRect.bottom - 1;
        if (intersects) {
          collisions.push(
            `toast "${toast.text}" (${Math.round(t.left)},${Math.round(t.top)}..${Math.round(t.right)},${Math.round(t.bottom)}) overlaps dialog control "${ctrlName}" (${Math.round(cRect.left)},${Math.round(cRect.top)}..${Math.round(cRect.right)},${Math.round(cRect.bottom)})`,
          );
        }
      }
    }
    return collisions;
  }, TID.toastItem);

  expect(
    overlaps,
    `[oracle:toast-dialog-clearance] ${label}: toast overlaps dialog control(s):\n${overlaps.join('\n')}`,
  ).toEqual([]);
}

/**
 * 8. Cards fit within one desktop viewport (`[UIC-A6]`): at `1440×900`, every visible summary
 * section card (`TID.sectionCard` / `TID.channelCard`) is `<= 900px` tall.
 */
export async function assertCardsFitDesktopViewport(page: Page, label: string): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport || viewport.width < 1440 || viewport.height < 900) return;

  const maxCardHeight = viewport.height;
  const failures: string[] = [];

  for (const testId of [TID.sectionCard, TID.channelCard]) {
    const cards = page.getByTestId(testId);
    const count = await cards.count();
    for (let i = 0; i < count; i += 1) {
      const card = cards.nth(i);
      if (!(await card.isVisible())) continue;
      const box = await card.boundingBox();
      if (!box) continue;
      if (box.height > maxCardHeight) {
        const heading = await card.evaluate((el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
          let n = walker.nextNode();
          while (n) {
            const h = n as HTMLElement;
            if (/^H[1-6]$/.test(h.tagName)) return (h.textContent ?? '').trim();
            n = walker.nextNode();
          }
          return (el.textContent ?? '').trim().slice(0, 40);
        });
        failures.push(
          `card "${heading}" height is ${Math.round(box.height)}px (must be <= ${maxCardHeight}px at ${viewport.width}x${viewport.height})`,
        );
      }
    }
  }

  expect(
    failures,
    `[oracle:card-height] ${label}: card(s) exceed one desktop viewport:\n${failures.join('\n')}`,
  ).toEqual([]);
}

/**
 * 9. Accessibility audit (`[UIC-E1..E6]` `[UIC-F3]`): `@axe-core/playwright` WCAG 2.2 AA check
 * with zero violations.
 */
export async function assertAxeWcag22aa(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG22AA_TAGS).analyze();
  const formatted = results.violations.map(
    (v) =>
      `${v.id} (${v.impact ?? 'unknown'}): ${v.help} -> ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
  );
  expect(
    formatted,
    `[oracle:axe-wcag22aa] ${label}: ${formatted.length} accessibility violation(s):\n${formatted.join('\n')}`,
  ).toEqual([]);
}

/**
 * Runs every quality oracle applicable to the current context & state.
 * Pass `{ axe: false }` only for transient intermediate states where an identical surface was
 * already axe-audited, or leave default `true` to run the full WCAG 2.2 AA scan in every state.
 */
export async function assertAllStateOracles(
  page: Page,
  spec: ContextSpec,
  stateName: string,
  options: { axe?: boolean; checkCards?: boolean } = {},
): Promise<void> {
  const label = `${formatContext(spec)} :: ${stateName}`;
  await assertNoHorizontalOverflow(page, label);
  await assertNoClippedText(page, label);
  await assertTouchTargetsAtLeast44px(page, label);
  await assertOpenLayersInsideViewport(page, label);
  await assertInPageAnchorsResolve(page, label);
  await assertToastsClearOfDialogControls(page, label);
  if (options.checkCards !== false) {
    await assertCardsFitDesktopViewport(page, label);
  }
  if (options.axe !== false) {
    await assertAxeWcag22aa(page, label);
  }
}
