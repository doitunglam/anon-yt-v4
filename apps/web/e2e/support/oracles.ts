import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../src/shared/ui/test-ids.js';
import type { ContextSpec, InputMode } from './contexts.js';
import { formatContext, isBelowSm } from './contexts.js';

/**
 * Reusable UI quality oracles (`specs/changes/channel/test-list.md`).
 *
 * Fixed oracle exports (shared with `docs/ui-checklist.md` `auto:` tags and `spec-coverage`):
 *   - `expectReflow`
 *   - `expectNoClippedText`
 *   - `expectTouchTargets44`
 *   - `expectLayersInViewport`
 *   - `expectHoverLayerPersists`
 *   - `expectAnchorsResolve`
 *   - `expectFocusNotObscured`
 *   - `expectToastsClearOfDialog`
 *   - `expectHeaderAligned`
 *   - `expectSentenceCase`
 *   - `expectCardsFitViewport`
 *   - `expectAxeClean`
 *
 * Every oracle locates elements strictly through ARIA roles, registered `TID.*` values, or DOM
 * TreeWalker / attribute inspection — never CSS classes, id selectors, positional pseudo-classes,
 * or bare tag selectors (`scripts/spec-coverage.mjs`).
 */

const WCAG22AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** 1. Document reflow (`[UIC-B4]`): zero horizontal scroll at any viewport width. */
export async function expectReflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `[oracle:expectReflow] ${label}: documentElement.scrollWidth (${metrics.scrollWidth}px) exceeds innerWidth (${metrics.innerWidth}px)`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

/**
 * 2. No clipped text (`[UIC-B3]` `[UIC-B4]`): every visible text-bearing element fits inside its
 * own box (`scrollWidth <= clientWidth + 2`) and inside the viewport & enclosing card/dialog,
 * unless intentionally clamped (`-webkit-line-clamp` or `text-overflow: ellipsis`) or explicitly
 * horizontally scrollable (`overflow-x: auto|scroll`).
 */
export async function expectNoClippedText(page: Page, label: string): Promise<void> {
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
        if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath.includes('inset(50%)')) continue;

        let hasDirectText = false;
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0) {
            hasDirectText = true;
            break;
          }
        }
        if (!hasDirectText) continue;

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

        if (rect.left < -2 || rect.right > vw + 2) {
          problems.push(
            `text escapes viewport "${snippet}" (left=${Math.round(rect.left)}, right=${Math.round(rect.right)}, vw=${vw})`,
          );
        }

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
    `[oracle:expectNoClippedText] ${label}: found ${issues.length} clipped/escaping text issue(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * 3. Mobile touch targets (`[UIC-B7]`): on viewports below `sm` (`< 768px`), every visible
 * interactive control has bounding-box height >= 44px AND width >= 44px.
 */
export async function expectTouchTargets44(page: Page, label: string): Promise<void> {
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
      if (box.height < 43.5 || box.width < 43.5) {
        failures.push(
          `${role} "${name}" is ${Math.round(box.width)}x${Math.round(box.height)}px (must be >= 44x44px below sm)`,
        );
      }
    }
  }

  expect(
    failures,
    `[oracle:expectTouchTargets44] ${label}: undersized controls below sm:\n${failures.join('\n')}`,
  ).toEqual([]);
}

/**
 * 4. Open floating layers inside viewport (`[UIC-B4]` `[UIC-A6]`): every visible open `Modal`,
 * `Popover`, `HoverCard`, `Menu`, `Tooltip`, or `Drawer` dropdown fits within `[0, innerWidth]`
 * and `[0, innerHeight]`.
 */
export async function expectLayersInViewport(page: Page, label: string): Promise<void> {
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
 * 7. Toast clearance (`[UIC-C4]` `[UIC-A6]`):
 * - Inside an open `Modal` (`[role="dialog"]`), visible toasts (`TID.toastItem`) never intersect
 *   any visible interactive control inside the dialog AND maintain at least `minGapPx` (default
 *   `8px`) vertical gap from controls whose horizontal spans overlap the toast.
 * - Outside a dialog (page-level toast), visible toasts sit below the fixed `AppShell.Header`
 *   (`toast.top >= header.bottom - 1`) and never intersect any header control (such as
 *   `Toggle colour scheme`).
 */
export async function expectToastsClearOfDialog(
  page: Page,
  label: string,
  options: { onlyControlNames?: readonly string[]; minGapPx?: number } = {},
): Promise<void> {
  const toasts = page.getByTestId(TID.toastItem);
  const toastCount = await toasts.count();
  if (toastCount === 0) return;

  const minGapPx = options.minGapPx ?? 8;

  const issues = await page.evaluate(
    ({ toastTestId, filterNames, requiredGap }) => {
      const visibleToasts = [...document.querySelectorAll(`[data-testid="${toastTestId}"]`)]
        .map((el) => ({
          text: ((el as HTMLElement).innerText ?? el.textContent ?? '').trim().slice(0, 40),
          rect: el.getBoundingClientRect(),
        }))
        .filter((t) => t.rect.width > 0 && t.rect.height > 0);
      if (visibleToasts.length === 0) return [];

      const collectControls = (root: Element): HTMLElement[] => {
        const controlSelector =
          '[role="button"], [role="textbox"], [role="combobox"], [role="tab"], [role="link"], [type="submit"], [type="button"], [href]';
        const controls = [...root.querySelectorAll(controlSelector)] as HTMLElement[];
        const seen = new Set<Element>(controls);
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as HTMLElement;
          node = walker.nextNode();
          if (
            el.tagName === 'BUTTON' ||
            el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.tagName === 'A'
          ) {
            if (!seen.has(el)) {
              seen.add(el);
              controls.push(el);
            }
          }
        }
        return controls;
      };

      const collisions: string[] = [];
      const openDialog = document.querySelector('[role="dialog"]');
      const dialogVisible =
        openDialog !== null &&
        (() => {
          const cs = window.getComputedStyle(openDialog);
          const r = openDialog.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        })();

      if (dialogVisible && openDialog) {
        const controls = collectControls(openDialog);
        const nameSet = filterNames ? new Set(filterNames) : null;

        for (const ctrl of controls) {
          const cs = window.getComputedStyle(ctrl);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const cRect = ctrl.getBoundingClientRect();
          if (cRect.width <= 0 || cRect.height <= 0) continue;

          const ctrlName =
            ctrl.getAttribute('aria-label')?.trim() ||
            ((ctrl as HTMLElement).innerText ?? ctrl.textContent ?? '').trim().slice(0, 40) ||
            ctrl.tagName.toLowerCase();

          if (nameSet && !nameSet.has(ctrlName)) continue;

          for (const toast of visibleToasts) {
            const t = toast.rect;
            const overlapsX = t.right > cRect.left + 1 && t.left < cRect.right - 1;
            const overlapsY = t.bottom > cRect.top + 1 && t.top < cRect.bottom - 1;
            if (overlapsX && overlapsY) {
              collisions.push(
                `toast "${toast.text}" (${Math.round(t.left)},${Math.round(t.top)}..${Math.round(t.right)},${Math.round(t.bottom)}) overlaps dialog control "${ctrlName}" (${Math.round(cRect.left)},${Math.round(cRect.top)}..${Math.round(cRect.right)},${Math.round(cRect.bottom)})`,
              );
              continue;
            }
            if (overlapsX && requiredGap > 0) {
              if (t.bottom <= cRect.top + 1) {
                const gap = cRect.top - t.bottom;
                if (gap < requiredGap - 0.5) {
                  collisions.push(
                    `toast "${toast.text}" has only ${Math.round(gap)}px gap above dialog control "${ctrlName}" (must be >= ${requiredGap}px)`,
                  );
                }
              } else if (cRect.bottom <= t.top + 1) {
                const gap = t.top - cRect.bottom;
                if (gap < requiredGap - 0.5) {
                  collisions.push(
                    `toast "${toast.text}" has only ${Math.round(gap)}px gap below dialog control "${ctrlName}" (must be >= ${requiredGap}px)`,
                  );
                }
              }
            }
          }
        }
        return collisions;
      }

      // Page-level toast (no open dialog): must sit below the fixed AppShell header and never
      // intersect any header control (e.g. Toggle colour scheme).
      let appHeader: HTMLElement | null = null;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();
        if (el.tagName !== 'HEADER' || el.closest('[role="dialog"]')) continue;
        const cs = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if ((cs.position === 'fixed' || cs.position === 'sticky') && r.width > 0 && r.height > 0) {
          appHeader = el;
          break;
        }
      }

      if (appHeader) {
        const hRect = appHeader.getBoundingClientRect();
        for (const toast of visibleToasts) {
          const t = toast.rect;
          if (t.top < hRect.bottom - 1) {
            collisions.push(
              `page toast "${toast.text}" top (${Math.round(t.top)}px) sits inside/above AppShell header (bottom=${Math.round(hRect.bottom)}px)`,
            );
          }
        }

        const headerControls = collectControls(appHeader);
        for (const ctrl of headerControls) {
          const cs = window.getComputedStyle(ctrl);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const cRect = ctrl.getBoundingClientRect();
          if (cRect.width <= 0 || cRect.height <= 0) continue;
          const ctrlName =
            ctrl.getAttribute('aria-label')?.trim() ||
            ((ctrl as HTMLElement).innerText ?? ctrl.textContent ?? '').trim().slice(0, 40) ||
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
                `page toast "${toast.text}" (${Math.round(t.left)},${Math.round(t.top)}..${Math.round(t.right)},${Math.round(t.bottom)}) overlaps header control "${ctrlName}" (${Math.round(cRect.left)},${Math.round(cRect.top)}..${Math.round(cRect.right)},${Math.round(cRect.bottom)})`,
              );
            }
          }
        }
      }

      return collisions;
    },
    {
      toastTestId: TID.toastItem,
      filterNames: options.onlyControlNames ?? null,
      requiredGap: minGapPx,
    },
  );

  expect(
    issues,
    `[oracle:expectToastsClearOfDialog] ${label}: toast clearance violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * 8. Cards fit within one desktop viewport (`[UIC-A6]`): at `1440×900`, every visible summary
 * section card (`TID.sectionCard` / `TID.channelCard`) is `<= 900px` tall.
 */
export async function expectCardsFitViewport(page: Page, label: string): Promise<void> {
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
    `[oracle:expectCardsFitViewport] ${label}: card(s) exceed one desktop viewport:\n${failures.join('\n')}`,
  ).toEqual([]);
}

/**
 * 9. Accessibility audit (`[UIC-E1..E6]` `[UIC-F3]`): `@axe-core/playwright` WCAG 2.2 AA check
 * with zero violations. Reports rule id, impact, target, HTML snippet, and failure summary.
 */
export async function expectAxeClean(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG22AA_TAGS).analyze();
  const formatted = results.violations.map((v) => {
    const firstNode = v.nodes[0];
    const html = firstNode ? firstNode.html.slice(0, 140) : '';
    const summary = firstNode?.failureSummary?.replace(/\s+/g, ' ').trim() ?? '';
    return `${v.id} (${v.impact ?? 'unknown'}, ${v.nodes.length} node(s)): ${v.help} | sample=${html} | ${summary}`;
  });
  expect(
    formatted,
    `[oracle:expectAxeClean] ${label}: ${formatted.length} accessibility violation(s):\n${formatted.join('\n')}`,
  ).toEqual([]);
}

/**
 * 10. Focus not obscured by fixed/sticky headers (`[UIC-E2]`, WCAG 2.2 SC 2.4.11):
 * Walks every focusable control forward with `Tab` and then backward from the bottom with
 * `Shift+Tab` (either across the whole page, or inside the currently open `[role="dialog"]`).
 * Every focused element outside the fixed/sticky header must sit fully below the header bottom
 * (`rect.top >= headerBottom - 1`) and completely inside the viewport.
 */
export async function expectFocusNotObscured(
  page: Page,
  label: string,
  options: { maxSteps?: number } = {},
): Promise<void> {
  const inDialog = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return false;
    const cs = window.getComputedStyle(d);
    const r = d.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  });

  const maxSteps = options.maxSteps ?? (inDialog ? 120 : 260);
  const violations = new Set<string>();

  await page.evaluate((dialogMode) => {
    const w = window as unknown as {
      __focusWalkVisited?: HTMLElement[];
      __focusWalkFirst?: HTMLElement | null;
      __focusWalkLast?: HTMLElement | null;
    };
    w.__focusWalkVisited = [];
    w.__focusWalkFirst = null;
    w.__focusWalkLast = null;
    if (!dialogMode) {
      window.scrollTo(0, 0);
      const active = document.activeElement as HTMLElement | null;
      if (active && typeof active.blur === 'function' && active !== document.body) {
        active.blur();
      }
    }
  }, inDialog);

  const inspectActive = async (direction: 'Tab' | 'Shift+Tab') =>
    page.evaluate(
      ({ dialogMode, dir }) => {
        const w = window as unknown as {
          __focusWalkVisited?: HTMLElement[];
          __focusWalkFirst?: HTMLElement | null;
          __focusWalkLast?: HTMLElement | null;
        };
        const active = document.activeElement as HTMLElement | null;
        if (!active || active === document.body || active === document.documentElement) {
          return { done: true, issue: null as string | null };
        }
        const rect = active.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          return { done: false, issue: null as string | null };
        }

        const dialog = dialogMode ? document.querySelector('[role="dialog"]') : null;
        if (dialogMode && dialog && !dialog.contains(active)) {
          return { done: true, issue: null as string | null };
        }

        const visited = w.__focusWalkVisited ?? [];
        const isFirstRepeat = dir === 'Tab' && visited.length >= 2 && active === w.__focusWalkFirst;

        if (dir === 'Tab') {
          if (!w.__focusWalkFirst) w.__focusWalkFirst = active;
          if (!visited.includes(active)) {
            visited.push(active);
            w.__focusWalkLast = active;
          }
          w.__focusWalkVisited = visited;
        }

        // Locate the fixed/sticky header relevant to this scope (Modal.Header inside dialog, or
        // AppShell.Header on the page). Static `<header>` cards like EntityHeader are excluded.
        let stickyHeader: HTMLElement | null = null;
        const root = dialog ?? document.body;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as HTMLElement;
          node = walker.nextNode();
          if (el.tagName !== 'HEADER') continue;
          if (!dialogMode && el.closest('[role="dialog"]')) continue;
          const cs = window.getComputedStyle(el);
          const hr = el.getBoundingClientRect();
          if (
            (cs.position === 'fixed' || cs.position === 'sticky') &&
            hr.width > 0 &&
            hr.height > 0
          ) {
            stickyHeader = el;
            break;
          }
        }

        const inHeader = Boolean(stickyHeader && stickyHeader.contains(active));
        const headerBottom = stickyHeader ? stickyHeader.getBoundingClientRect().bottom : 0;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const desc = (
          active.getAttribute('aria-label')?.trim() ||
          (active.innerText ?? active.textContent ?? '').trim() ||
          active.getAttribute('data-testid') ||
          active.tagName.toLowerCase()
        )
          .replace(/\s+/g, ' ')
          .slice(0, 50);

        let issue: string | null = null;
        if (!inHeader && headerBottom > 0 && rect.top < headerBottom - 1) {
          issue = `${dir}: focused "${desc}" top (${Math.round(rect.top)}px) is obscured by sticky header (bottom=${Math.round(headerBottom)}px)`;
        } else if (rect.top < -1 || rect.bottom > vh + 1 || rect.left < -1 || rect.right > vw + 1) {
          issue = `${dir}: focused "${desc}" (${Math.round(rect.left)},${Math.round(rect.top)}..${Math.round(rect.right)},${Math.round(rect.bottom)}) is outside viewport (${vw}x${vh})`;
        }

        const wrappedBack = dir === 'Shift+Tab' && active === w.__focusWalkFirst;
        return { done: isFirstRepeat || wrappedBack, issue };
      },
      { dialogMode: inDialog, dir: direction },
    );

  try {
    // 1. Forward Tab walk through the whole page / open modal.
    let forwardSteps = 0;
    for (let i = 0; i < maxSteps; i += 1) {
      await page.keyboard.press('Tab');
      forwardSteps += 1;
      const result = await inspectActive('Tab');
      if (result.issue) violations.add(result.issue);
      if (result.done) break;
    }

    // 2. Focus the bottom-most visited control (scrolled to the bottom of the page / modal) and
    // walk backward with Shift+Tab all the way back to the top.
    const hasBottom = await page.evaluate((dialogMode) => {
      const w = window as unknown as { __focusWalkLast?: HTMLElement | null };
      const last = w.__focusWalkLast;
      if (!last) return false;
      if (!dialogMode) {
        window.scrollTo(0, document.documentElement.scrollHeight);
      }
      last.focus();
      return true;
    }, inDialog);

    if (hasBottom) {
      const backwardLimit = Math.min(maxSteps, forwardSteps + 5);
      for (let i = 0; i < backwardLimit; i += 1) {
        await page.keyboard.press('Shift+Tab');
        const result = await inspectActive('Shift+Tab');
        if (result.issue) violations.add(result.issue);
        if (result.done) break;
      }
    }
  } finally {
    await page.evaluate(() => {
      const w = window as unknown as {
        __focusWalkVisited?: HTMLElement[];
        __focusWalkFirst?: HTMLElement | null;
        __focusWalkLast?: HTMLElement | null;
      };
      delete w.__focusWalkVisited;
      delete w.__focusWalkFirst;
      delete w.__focusWalkLast;
    });
  }

  const list = [...violations];
  expect(
    list,
    `[oracle:expectFocusNotObscured] ${label}: ${list.length} obscured/off-viewport focus stop(s):\n${list.join('\n')}`,
  ).toEqual([]);
}

/**
 * 11. Mobile AppShell header vertical alignment: every visible interactive child of the fixed
 * `AppShell.Header` (and the brand link's rendered text line box) has its vertical centre within
 * `maxDeltaPx` (default `2px`) of the header's vertical centre and of its peers.
 */
export async function expectHeaderAligned(
  page: Page,
  label: string,
  options: { maxDeltaPx?: number } = {},
): Promise<void> {
  const maxDeltaPx = options.maxDeltaPx ?? 2;

  const issues = await page.evaluate((tolerance) => {
    let appHeader: HTMLElement | null = null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const el = node as HTMLElement;
      node = walker.nextNode();
      if (el.tagName !== 'HEADER' || el.closest('[role="dialog"]')) continue;
      const cs = window.getComputedStyle(el);
      const hr = el.getBoundingClientRect();
      if ((cs.position === 'fixed' || cs.position === 'sticky') && hr.width > 0 && hr.height > 0) {
        appHeader = el;
        break;
      }
    }
    if (!appHeader) return ['AppShell fixed header not found'];

    const hRect = appHeader.getBoundingClientRect();
    const headerCenterY = (hRect.top + hRect.bottom) / 2;
    const problems: string[] = [];
    const centres: Array<{ name: string; y: number }> = [];

    const innerWalker = document.createTreeWalker(appHeader, NodeFilter.SHOW_ELEMENT);
    let child = innerWalker.nextNode();
    while (child) {
      const el = child as HTMLElement;
      child = innerWalker.nextNode();
      const isControl =
        el.tagName === 'BUTTON' ||
        el.tagName === 'A' ||
        el.getAttribute('role') === 'button' ||
        el.getAttribute('role') === 'link';
      if (!isControl) continue;

      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;

      const name = (
        el.getAttribute('aria-label')?.trim() ||
        (el.innerText ?? el.textContent ?? '').trim() ||
        el.tagName.toLowerCase()
      ).slice(0, 40);

      const boxCenterY = (r.top + r.bottom) / 2;
      centres.push({ name, y: boxCenterY });
      if (Math.abs(boxCenterY - headerCenterY) > tolerance) {
        problems.push(
          `header item "${name}" box vertical centre (${boxCenterY.toFixed(1)}px) differs from header centre (${headerCenterY.toFixed(1)}px) by ${Math.abs(boxCenterY - headerCenterY).toFixed(1)}px (max ${tolerance}px)`,
        );
      }

      // For text-bearing links like the brand title, also check the rendered text line box centre
      // so a 44px flex/block wrapper that fails to centre its text is caught.
      const trimmedText = (el.textContent ?? '').trim();
      if (trimmedText.length > 0) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const textRect = range.getBoundingClientRect();
        if (textRect.height > 0) {
          const textCenterY = (textRect.top + textRect.bottom) / 2;
          centres.push({ name: `${name} (text)`, y: textCenterY });
          if (Math.abs(textCenterY - headerCenterY) > tolerance) {
            problems.push(
              `header item "${name}" text vertical centre (${textCenterY.toFixed(1)}px) differs from header centre (${headerCenterY.toFixed(1)}px) by ${Math.abs(textCenterY - headerCenterY).toFixed(1)}px (max ${tolerance}px)`,
            );
          }
        }
      }
    }

    if (centres.length >= 2) {
      let minItem = centres[0]!;
      let maxItem = centres[0]!;
      for (const item of centres) {
        if (item.y < minItem.y) minItem = item;
        if (item.y > maxItem.y) maxItem = item;
      }
      if (maxItem.y - minItem.y > tolerance) {
        problems.push(
          `header items vertical centre spread is ${(maxItem.y - minItem.y).toFixed(1)}px between "${minItem.name}" (${minItem.y.toFixed(1)}px) and "${maxItem.name}" (${maxItem.y.toFixed(1)}px) (max ${tolerance}px)`,
        );
      }
    }

    return problems;
  }, maxDeltaPx);

  expect(
    issues,
    `[oracle:expectHeaderAligned] ${label}: header alignment issue(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * Single centralized allowlist of proper nouns and acronyms permitted in uppercase after the first
 * word of a UI heading, dialog title, or button (`[UIC-D5]`).
 */
export const SENTENCE_CASE_ALLOWLIST: ReadonlySet<string> = new Set([
  'AI',
  'API',
  'CAS',
  'CSS',
  'HTML',
  'HTTP',
  'ID',
  'JSON',
  'OK',
  'OS',
  'URL',
  'All-in-One',
  'Studio',
]);

/**
 * Pure sentence-case checker: splits `text` into sentence/colon segments and returns every
 * non-initial word that starts with a capital letter (`A–Z` followed by a lowercase letter) and is
 * not in `SENTENCE_CASE_ALLOWLIST`.
 */
export function findSentenceCaseViolations(
  text: string,
  allowlist: ReadonlySet<string> = SENTENCE_CASE_ALLOWLIST,
): string[] {
  const offending: string[] = [];
  const segments = text
    .split(/(?::\s+|[.!?]\s+)/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const words = segment
      .split(/\s+/)
      .map((raw) => raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
      .filter(Boolean);
    for (let i = 1; i < words.length; i += 1) {
      const word = words[i]!;
      if (allowlist.has(word)) continue;
      if (/^[A-Z0-9]{2,}$/.test(word)) continue;
      if (/^[A-Z][a-z]/.test(word)) {
        offending.push(word);
      }
    }
  }
  return offending;
}

/**
 * 12. Sentence case (`[UIC-D5]`): every visible heading (`h1`–`h6` / `role="heading"`), dialog
 * title, and UI button (`button` / `role="button"`) uses sentence case (excluding user-entered
 * entity names passed via `ignoreTexts` and channel-card name triggers).
 */
export async function expectSentenceCase(
  page: Page,
  label: string,
  options: { ignoreTexts?: readonly string[] } = {},
): Promise<void> {
  const candidates = await page.evaluate(
    ({ channelCardId }) => {
      const results: Array<{ kind: string; text: string }> = [];
      const seen = new Set<Element>();

      const record = (el: HTMLElement, kind: string) => {
        if (seen.has(el)) return;
        seen.add(el);
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const text = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text.length === 0) return;
        results.push({ kind, text });
      };

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();

        if (/^H[1-6]$/.test(el.tagName) || el.getAttribute('role') === 'heading') {
          record(el, el.tagName.toLowerCase());
          continue;
        }
        if (el.getAttribute('role') === 'dialog') {
          const labelledBy = el.getAttribute('aria-labelledby');
          if (labelledBy) {
            for (const id of labelledBy.split(/\s+/)) {
              const titleEl = document.getElementById(id);
              if (titleEl) record(titleEl, 'dialog-title');
            }
          }
          continue;
        }
        if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') {
          // Skip channel-name card triggers (user-entered channel names, not UI chrome).
          const card = el.closest(`[data-testid="${channelCardId}"]`);
          if (card && !el.hasAttribute('data-testid')) continue;
          record(el, 'button');
        }
      }
      return results;
    },
    { channelCardId: TID.channelCard },
  );

  const ignoreSet = new Set((options.ignoreTexts ?? []).map((t) => t.trim()));
  const issues: string[] = [];
  for (const candidate of candidates) {
    if (ignoreSet.has(candidate.text)) continue;
    const badWords = findSentenceCaseViolations(candidate.text);
    if (badWords.length > 0) {
      issues.push(
        `${candidate.kind} "${candidate.text}" violates sentence case (unexpected capitalized word(s): ${badWords.join(', ')})`,
      );
    }
  }

  expect(
    issues,
    `[oracle:expectSentenceCase] ${label}: sentence-case violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * Runs every structural/layout quality oracle applicable to the current context & state.
 * Set `axe: true` to include `expectAxeClean` in the same call.
 */
export async function expectAllStateOracles(
  page: Page,
  spec: ContextSpec,
  stateName: string,
  options: { axe?: boolean; checkCards?: boolean } = {},
): Promise<void> {
  const label = `${formatContext(spec)} :: ${stateName}`;
  await expectReflow(page, label);
  await expectNoClippedText(page, label);
  await expectTouchTargets44(page, label);
  await expectLayersInViewport(page, label);
  await expectAnchorsResolve(page, label);
  await expectToastsClearOfDialog(page, label);
  if (options.checkCards !== false) {
    await expectCardsFitViewport(page, label);
  }
  if (options.axe === true) {
    await expectAxeClean(page, label);
  }
}
