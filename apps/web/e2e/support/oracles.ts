import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID, UI } from '../../src/shared/ui/test-ids.js';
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
 *   - `expectAlignment`           (Round 3 `[UIC-H2]`, `REQ-channel-036.S2`)
 *   - `expectTokenForms`          (Round 3 `[UIC-H3]`, `REQ-channel-036.S1`)
 *   - `expectExplainTooltips`     (Round 3 `[UIC-H4]`, `REQ-channel-035.S1`)
 *   - `expectEntityProfileHeader` (Round 3 `[UIC-H5]`, `REQ-channel-033.S1..S3`)
 *   - `expectMinFontSize`         (Round 3 review, `REQ-channel-036.S4`, ui-guide §12.1 type floor)
 *   - `expectProfileIdentityFits` (Round 3 review, `REQ-channel-033.S4`)
 *   - `expectStepFoldAboveGateBand` (Round 3 review, `REQ-channel-030.S7`)
 *
 * Every oracle locates elements strictly through ARIA roles, registered `TID.*` / `UI.*` values,
 * or DOM TreeWalker / attribute inspection — never CSS classes, id selectors, positional
 * pseudo-classes, or bare tag selectors (`scripts/spec-coverage.mjs`).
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
 * Headings of a page's primary workspace card (`docs/ui-guide.md` §1.4): the one card where the
 * owner does the page's job. It may be up to `PRIMARY_WORKSPACE_CARD_FACTOR` × the viewport height.
 */
export const PRIMARY_WORKSPACE_CARD_HEADINGS: ReadonlySet<string> = new Set([
  UI.outputPlanSectionHeading.name,
]);
export const PRIMARY_WORKSPACE_CARD_FACTOR = 1.2;

/**
 * 8. Cards fit within one desktop viewport (`[UIC-A6]`): at `1440×900`, every visible summary
 * section card (`TID.sectionCard` / `TID.channelCard`) is `<= 900px` tall; the page's primary
 * workspace card (`PRIMARY_WORKSPACE_CARD_HEADINGS`, e.g. `Production plan`) is `<= 1080px` tall
 * (1.2 × viewport, stress profile included).
 */
export async function expectCardsFitViewport(page: Page, label: string): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport || viewport.width < 1440 || viewport.height < 900) return;

  const summaryMax = viewport.height;
  const primaryMax = Math.round(viewport.height * PRIMARY_WORKSPACE_CARD_FACTOR);
  const failures: string[] = [];

  for (const testId of [TID.sectionCard, TID.channelCard]) {
    const cards = page.getByTestId(testId);
    const count = await cards.count();
    for (let i = 0; i < count; i += 1) {
      const card = cards.nth(i);
      if (!(await card.isVisible())) continue;
      const box = await card.boundingBox();
      if (!box) continue;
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
      const maxCardHeight = PRIMARY_WORKSPACE_CARD_HEADINGS.has(heading) ? primaryMax : summaryMax;
      if (box.height > maxCardHeight) {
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
  // The five pipeline steps are proper nouns (`STEP_LABELS`), e.g. `Show 2 more in Assembly`
  'Topic',
  'Investigation',
  'Script',
  'Material',
  'Assembly',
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

export interface AlignmentOracleOptions {
  /** Maximum allowed vertical or horizontal centre/edge delta in pixels (default `1`). */
  tolerancePx?: number;
}

/**
 * 13. Bounding-box alignment (`[UIC-H2]`, `REQ-channel-036.S2`, `RULE-align`):
 * - Timeline bullet centre-y == step title centre-y (`±1px`) for every visible step;
 * - Icon centre-y == label line-box centre-y (`±1px`) for every `CategoryText`, `ActorChip`, and
 *   icon-bearing single-line button inside visible cards/headers;
 * - Repeated `TID.outputItem` rows in `Production plan` share identical column `x` edges (`±1px`)
 *   for `grip`, `kindIcon`, `name`, `actorChip`, and `menu` at `>= 768px`, even when kind text is
 *   omitted (`kindLabel === name`).
 */
export async function expectAlignment(
  page: Page,
  label: string,
  options: AlignmentOracleOptions = {},
): Promise<void> {
  const tolerancePx = options.tolerancePx ?? 1;

  const issues = await page.evaluate(
    ({ tolerance, categoryId, actorId, outputId, outputNameId }) => {
      const problems: string[] = [];

      const isVisible = (el: Element): boolean => {
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const textLineCenterY = (root: Element, skipInteractive = false): number | null => {
        const rects: DOMRect[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const text = (node.textContent ?? '').trim();
          if (text.length > 0) {
            const parent = node.parentElement;
            const tag = parent?.tagName ?? '';
            if (
              parent &&
              tag !== 'STYLE' &&
              tag !== 'SCRIPT' &&
              (!skipInteractive || !parent.closest('button, [role="button"], input, label')) &&
              isVisible(parent)
            ) {
              const parentCs = window.getComputedStyle(parent);
              if (
                parentCs.clip === 'rect(0px, 0px, 0px, 0px)' ||
                parentCs.clipPath.includes('inset(50%)')
              ) {
                node = walker.nextNode();
                continue;
              }
              const range = document.createRange();
              range.selectNodeContents(node);
              const rect = range.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) rects.push(rect);
            }
          }
          node = walker.nextNode();
        }
        if (rects.length === 0) return null;
        const top = Math.min(...rects.map((r) => r.top));
        const bottom = Math.max(...rects.map((r) => r.bottom));
        return (top + bottom) / 2;
      };

      const findFirstSvg = (root: Element, skipInsideSelector?: string): SVGElement | null => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as Element;
          node = walker.nextNode();
          if (el.tagName.toLowerCase() !== 'svg') continue;
          if (skipInsideSelector && el.closest(skipInsideSelector)) continue;
          if (isVisible(el)) return el as SVGElement;
        }
        return null;
      };

      // A. Timeline bullet <-> step title alignment (±tolerancePx).
      const stepItems = [...document.querySelectorAll('[data-testid^="step-timeline-"]')].filter(
        isVisible,
      );
      for (const stepEl of stepItems) {
        const stepId = stepEl.getAttribute('data-testid') ?? 'step';
        let bulletEl: HTMLElement | null = null;
        let titleEl: HTMLElement | null = null;
        let fallbackTitleContainer: HTMLElement | null = null;

        const walker = document.createTreeWalker(stepEl, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as HTMLElement;
          node = walker.nextNode();
          if (el.closest(`[data-testid="${outputId}"]`)) continue;
          const cls = el.getAttribute('class') ?? '';
          if (!bulletEl && cls.includes('Timeline-itemBullet') && isVisible(el)) {
            bulletEl = el;
          }
          if (!fallbackTitleContainer && cls.includes('Timeline-itemTitle') && isVisible(el)) {
            fallbackTitleContainer = el;
          }
          if (
            !titleEl &&
            (/^H[2-4]$/.test(el.tagName) || el.getAttribute('role') === 'heading') &&
            isVisible(el)
          ) {
            titleEl = el;
          }
        }

        if (!bulletEl) {
          problems.push(`${stepId}: Timeline bullet element not found`);
          continue;
        }
        const titleTarget = titleEl ?? fallbackTitleContainer;
        if (!titleTarget) {
          problems.push(`${stepId}: step title element not found`);
          continue;
        }

        const bRect = bulletEl.getBoundingClientRect();
        const tCenter = titleEl
          ? (() => {
              const r = titleEl.getBoundingClientRect();
              return r.top + r.height / 2;
            })()
          : textLineCenterY(titleTarget, true);
        if (tCenter === null) {
          problems.push(`${stepId}: step title has no measurable text line box`);
          continue;
        }
        if (bRect.height < 28 || bRect.width < 28) {
          problems.push(
            `${stepId}: Timeline bullet is ${Math.round(bRect.width)}x${Math.round(bRect.height)}px (expected ~32px)`,
          );
        }
        const bCenter = bRect.top + bRect.height / 2;
        if (Math.abs(bCenter - tCenter) > tolerance) {
          problems.push(
            `${stepId}: bullet centre-y (${bCenter.toFixed(1)}px) differs from step title "${(titleTarget.textContent ?? '').trim().slice(0, 30)}" centre-y (${tCenter.toFixed(1)}px) by ${Math.abs(bCenter - tCenter).toFixed(1)}px (max ±${tolerance}px)`,
          );
        }
      }

      // B. Icon + label pairs (±tolerancePx) in CategoryText, ActorChip, and single-line Buttons.
      const pairContainers: Array<{ el: Element; kind: string }> = [];
      for (const el of document.querySelectorAll(`[data-testid="${categoryId}"]`)) {
        if (isVisible(el)) pairContainers.push({ el, kind: 'CategoryText' });
      }
      for (const el of document.querySelectorAll(`[data-testid="${actorId}"]`)) {
        if (isVisible(el)) pairContainers.push({ el, kind: 'ActorChip' });
      }
      const btnWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let btnNode = btnWalker.nextNode();
      while (btnNode) {
        const el = btnNode as HTMLElement;
        btnNode = btnWalker.nextNode();
        if (el.tagName !== 'BUTTON') continue;
        if (!isVisible(el)) continue;
        if (el.getAttribute('data-testid') === actorId) continue;
        if (
          !el.closest('[data-testid="section-card"], [data-testid="channel-card"], [role="dialog"]')
        ) {
          continue;
        }
        const text = (el.innerText ?? el.textContent ?? '').trim();
        if (text.length === 0) continue;
        pairContainers.push({ el, kind: `Button "${text.slice(0, 30)}"` });
      }

      for (const { el, kind } of pairContainers) {
        const svg = findFirstSvg(el);
        if (!svg) continue;
        const textCenter = textLineCenterY(el);
        if (textCenter === null) continue;
        const svgRect = svg.getBoundingClientRect();
        const svgCenter = svgRect.top + svgRect.height / 2;
        if (Math.abs(svgCenter - textCenter) > tolerance) {
          problems.push(
            `${kind}: icon centre-y (${svgCenter.toFixed(1)}px) differs from label centre-y (${textCenter.toFixed(1)}px) by ${Math.abs(svgCenter - textCenter).toFixed(1)}px (max ±${tolerance}px)`,
          );
        }
      }

      // C. Shared row column grid (±tolerancePx) across all visible output rows at >= 768px.
      if (window.innerWidth >= 768) {
        const rows = [...document.querySelectorAll(`[data-testid="${outputId}"]`)].filter(
          isVisible,
        );
        if (rows.length >= 2) {
          type ColName = 'grip' | 'kindIcon' | 'name' | 'actor' | 'menu';
          const baselines: Partial<Record<ColName, { x: number; rowName: string }>> = {};

          for (const row of rows) {
            const nameEl = row.querySelector(`[data-testid="${outputNameId}"]`);
            const rowName = (nameEl?.textContent ?? '').trim() || 'unnamed output';

            const gripEl = row.querySelector('[aria-label^="Reorder "]');
            const kindIconEl = findFirstSvg(
              row,
              `[aria-label^="Reorder "], [aria-label^="Actions for "], [data-testid="${actorId}"]`,
            );
            const actorEl = row.querySelector(`[data-testid="${actorId}"]`);
            const menuEl = row.querySelector('[aria-label^="Actions for "]');

            const cols: Array<[ColName, Element | null]> = [
              ['grip', gripEl],
              ['kindIcon', kindIconEl],
              ['name', nameEl],
              ['actor', actorEl],
              ['menu', menuEl],
            ];

            // The name column must never shrink below the name's first word (round 3 review: at
            // 768 fixed side columns squeezed it to 2.5px, which ellipsis hid from the clip oracle).
            if (nameEl && isVisible(nameEl)) {
              const firstWord = rowName.split(/\s+/)[0] ?? '';
              const canvas = document.createElement('canvas');
              const ctx2d = canvas.getContext('2d');
              if (ctx2d && firstWord.length > 0) {
                ctx2d.font = window.getComputedStyle(nameEl).font;
                const wordWidth = ctx2d.measureText(firstWord).width;
                const nameWidth = nameEl.getBoundingClientRect().width;
                if (nameWidth + tolerance < wordWidth) {
                  problems.push(
                    `output row "${rowName}": name column is ${nameWidth.toFixed(1)}px wide, narrower than its first word "${firstWord}" (${wordWidth.toFixed(1)}px)`,
                  );
                }
              }
            }

            for (const [col, colEl] of cols) {
              if (!colEl || !isVisible(colEl)) {
                problems.push(`output row "${rowName}": missing visible "${col}" column`);
                continue;
              }
              const x = colEl.getBoundingClientRect().left;
              const base = baselines[col];
              if (!base) {
                baselines[col] = { x, rowName };
              } else if (Math.abs(x - base.x) > tolerance) {
                problems.push(
                  `output row "${rowName}" column "${col}" x=${x.toFixed(1)}px drifts from "${base.rowName}" x=${base.x.toFixed(1)}px by ${Math.abs(x - base.x).toFixed(1)}px (max ±${tolerance}px)`,
                );
              }
            }
          }
        }
      }

      return problems;
    },
    {
      tolerance: tolerancePx,
      categoryId: TID.categoryText,
      actorId: TID.actorChip,
      outputId: TID.outputItem,
      outputNameId: TID.outputItemName,
    },
  );

  expect(
    issues,
    `[oracle:expectAlignment] ${label}: alignment violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

export interface TokenFormsOracleOptions {
  /** Require detail-page tokens (`ActorChip`, `gateBand`, `Production plan` legend) to be present. */
  expectDetailTokens?: boolean;
  /** True when running under `prefers-reduced-motion: reduce` (Producing dot must not pulse). */
  reducedMotion?: boolean;
}

/**
 * 14. Distinct token forms (`[UIC-H3]`, `REQ-channel-036.S1`, `RULE-token-forms`):
 * - `EntityStatusBadge`: dot + visible word (only status uses a coloured dot; `Producing` pulses
 *   unless `reducedMotion: true`);
 * - `CategoryText`: Tabler `<svg>` + dimmed text, transparent background, zero border (never a pill);
 * - `ActorChip`: round avatar chip (`data-actor="you|agent"`), distinct `You` vs `Agent` avatars;
 * - Pipeline steps: `Pause for me` / `Keep going` `SegmentedControl` + `TID.gateBand` + legend;
 * - Slop guards: zero resting card drop shadows and never `>= 3` inline icon buttons in an output row.
 */
export async function expectTokenForms(
  page: Page,
  label: string,
  options: TokenFormsOracleOptions = {},
): Promise<void> {
  const { expectDetailTokens = false, reducedMotion = false } = options;

  const issues = await page.evaluate(
    ({
      statusId,
      categoryId,
      actorId,
      gateBandId,
      outputId,
      channelCardId,
      sectionCardId,
      headerMetaId,
      requireDetail,
      isReducedMotion,
    }) => {
      const problems: string[] = [];

      const isVisible = (el: Element): boolean => {
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const findDotInStatusPill = (pill: Element): HTMLElement | null => {
        const pillBg = window.getComputedStyle(pill).backgroundColor;
        const walker = document.createTreeWalker(pill, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as HTMLElement;
          node = walker.nextNode();
          if (el.getAttribute('aria-hidden') !== 'true') continue;
          const rect = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          const radius = Number.parseFloat(cs.borderTopLeftRadius);
          const isCircle =
            rect.width >= 6 &&
            rect.height >= 6 &&
            Math.abs(rect.width - rect.height) <= 2 &&
            (cs.borderTopLeftRadius.includes('%') || radius >= rect.width / 2 - 1);
          const hasDistinctColor =
            cs.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            cs.backgroundColor !== 'transparent' &&
            cs.backgroundColor !== pillBg;
          if (isCircle && hasDistinctColor) return el;
        }
        return null;
      };

      // 1. Status pills must use dot + word form.
      const statusPills = [...document.querySelectorAll(`[data-testid="${statusId}"]`)].filter(
        isVisible,
      );
      for (const pill of statusPills) {
        const status = pill.getAttribute('data-status') ?? 'unknown';
        const text = (pill.textContent ?? '').trim();
        if (text.length === 0) {
          problems.push(`EntityStatusBadge (${status}) has empty text`);
        }
        const dot = findDotInStatusPill(pill);
        if (!dot) {
          problems.push(
            `EntityStatusBadge "${text}" (${status}) does not render a circular coloured status dot (>= 6px)`,
          );
          continue;
        }
        if (status === 'producing') {
          const anim = window.getComputedStyle(dot).animationName;
          if (isReducedMotion && anim !== 'none') {
            problems.push(
              `Producing status dot animates ("${anim}") despite prefers-reduced-motion: reduce`,
            );
          } else if (!isReducedMotion && anim === 'none') {
            problems.push('Producing status dot does not pulse (animation-name is "none")');
          }
        }
      }

      // 2. CategoryText must exist when cards or profile header exist, and have no fill or border.
      const hasCardsOrHeader =
        document.querySelectorAll(
          `[data-testid="${channelCardId}"], [data-testid="${headerMetaId}"]`,
        ).length > 0;
      const categories = [...document.querySelectorAll(`[data-testid="${categoryId}"]`)].filter(
        isVisible,
      );
      if (hasCardsOrHeader && categories.length === 0) {
        problems.push(
          `expected at least one visible CategoryText ([data-testid="${categoryId}"]) for niche/meta`,
        );
      }
      for (const cat of categories) {
        const text = (cat.textContent ?? '').trim();
        const cs = window.getComputedStyle(cat);
        if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
          problems.push(
            `CategoryText "${text}" has non-transparent background "${cs.backgroundColor}" (must not be a pill)`,
          );
        }
        const borderWidths = [
          cs.borderTopWidth,
          cs.borderRightWidth,
          cs.borderBottomWidth,
          cs.borderLeftWidth,
        ];
        if (borderWidths.some((w) => Number.parseFloat(w) > 0)) {
          problems.push(
            `CategoryText "${text}" has visible border (${borderWidths.join('/')}) — must not be a pill`,
          );
        }
        let hasSvg = false;
        const walker = document.createTreeWalker(cat, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          if ((n as Element).tagName.toLowerCase() === 'svg') {
            hasSvg = true;
            break;
          }
          n = walker.nextNode();
        }
        if (!hasSvg) {
          problems.push(`CategoryText "${text}" is missing its Tabler icon`);
        }
      }

      // 3. ActorChips must render round avatar chips with distinct You vs Agent styling.
      const outputRows = [...document.querySelectorAll(`[data-testid="${outputId}"]`)].filter(
        isVisible,
      );
      const actorChips = [...document.querySelectorAll(`[data-testid="${actorId}"]`)].filter(
        isVisible,
      );
      if ((requireDetail || outputRows.length > 0) && actorChips.length === 0) {
        problems.push(
          `expected visible ActorChip ([data-testid="${actorId}"]) elements on detail page`,
        );
      }

      let youAvatarStyle: string | null = null;
      let agentAvatarStyle: string | null = null;
      let youAvatarFill: string | null = null;
      let agentAvatarFill: string | null = null;

      for (const chip of actorChips) {
        const actor = chip.getAttribute('data-actor');
        const text = (chip.textContent ?? '').trim();
        if (actor !== 'you' && actor !== 'agent') {
          problems.push(`ActorChip "${text}" has invalid data-actor="${String(actor)}"`);
        }
        const chipCs = window.getComputedStyle(chip);
        if (Number.parseFloat(chipCs.borderTopLeftRadius) < 10) {
          problems.push(
            `ActorChip "${text}" border-radius (${chipCs.borderTopLeftRadius}) is not a round chip`,
          );
        }
        // Inspect the avatar inside the chip.
        let avatarSig: string | null = null;
        let avatarFill: string | null = null;
        const walker = document.createTreeWalker(chip, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          const el = n as HTMLElement;
          n = walker.nextNode();
          const cls = el.getAttribute('class') ?? '';
          const r = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          const isRoundAvatar =
            cls.includes('Avatar-root') ||
            (r.width >= 14 &&
              r.height >= 14 &&
              Math.abs(r.width - r.height) <= 2 &&
              (cs.borderTopLeftRadius.includes('%') ||
                Number.parseFloat(cs.borderTopLeftRadius) >= r.width / 2 - 1));
          if (isRoundAvatar) {
            // Mantine paints an Avatar's fill on an inner part (`placeholder`), not always on the
            // root: the fill is the first non-transparent background inside the avatar box.
            avatarFill = 'transparent';
            const fillWalker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
            let f: Node | null = el;
            while (f) {
              const bg = window.getComputedStyle(f as Element).backgroundColor;
              if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                avatarFill = bg;
                break;
              }
              f = fillWalker.nextNode();
            }
            avatarSig = `${avatarFill}|${cs.borderColor}|${cs.color}`;
            break;
          }
        }
        if (!avatarSig) {
          problems.push(`ActorChip "${text}" (${String(actor)}) is missing its round Avatar`);
        } else if (actor === 'you' && !youAvatarStyle) {
          youAvatarStyle = avatarSig;
          youAvatarFill = avatarFill;
        } else if (actor === 'agent' && !agentAvatarStyle) {
          agentAvatarStyle = avatarSig;
          agentAvatarFill = avatarFill;
        }
      }

      // `You` = filled ink avatar, `Agent` = outlined: in BOTH schemes the two must differ in fill
      // (round 3 review: in dark both rendered hollow and differed only by glyph/colour).
      const scheme = document.documentElement.getAttribute('data-mantine-color-scheme') ?? 'light';
      if (youAvatarFill !== null && youAvatarFill === 'transparent') {
        problems.push(`ActorChip "You" avatar has no fill in ${scheme} (must be filled ink)`);
      }
      if (youAvatarFill !== null && agentAvatarFill !== null && youAvatarFill === agentAvatarFill) {
        problems.push(
          `ActorChip "You" and "Agent" avatars share one fill (${youAvatarFill}) in ${scheme} (You filled, Agent outlined)`,
        );
      }

      if (youAvatarStyle && agentAvatarStyle && youAvatarStyle === agentAvatarStyle) {
        problems.push(
          `ActorChip "You" and "Agent" share identical avatar styling (${youAvatarStyle})`,
        );
      }

      // 4. Gate controls, gate bands, and Production plan legend.
      const stepItems = [...document.querySelectorAll('[data-testid^="step-timeline-"]')].filter(
        isVisible,
      );
      if (stepItems.length > 0) {
        const gateBands = [...document.querySelectorAll(`[data-testid="${gateBandId}"]`)].filter(
          isVisible,
        );
        if (gateBands.length < stepItems.length) {
          problems.push(
            `expected ${stepItems.length} visible gate bands ([data-testid="${gateBandId}"]), found ${gateBands.length}`,
          );
        }
        for (const band of gateBands) {
          const gate = band.getAttribute('data-gate');
          if (gate !== 'pause' && gate !== 'flow') {
            problems.push(`gateBand has invalid data-gate="${String(gate)}"`);
          }
        }
        for (const stepEl of stepItems) {
          const stepText = stepEl.textContent ?? '';
          if (!stepText.includes('Pause for me') || !stepText.includes('Keep going')) {
            problems.push(
              `${stepEl.getAttribute('data-testid')}: missing Pause for me / Keep going SegmentedControl`,
            );
          }
        }

        // Production plan section card must include a legend explaining actor chips and pause band.
        const planCard = [...document.querySelectorAll(`[data-testid="${sectionCardId}"]`)].find(
          (card) => (card.textContent ?? '').includes('Production plan'),
        );
        if (planCard) {
          const cardText = planCard.textContent ?? '';
          const hasLegend =
            /who signs off/i.test(cardText) ||
            (/pipeline waits/i.test(cardText) && /You/.test(cardText) && /Agent/.test(cardText));
          if (!hasLegend) {
            problems.push(
              'Production plan card is missing its one-line legend naming actor chips and pause gate band',
            );
          }
        }
      }

      // 5. Slop guards: zero resting card drop shadows, and < 3 inline icon-only buttons per output row.
      for (const card of document.querySelectorAll(
        `[data-testid="${channelCardId}"], [data-testid="${sectionCardId}"]`,
      )) {
        if (!isVisible(card)) continue;
        const shadow = window.getComputedStyle(card).boxShadow;
        if (shadow && shadow !== 'none') {
          problems.push(`resting card has decorative drop shadow: box-shadow="${shadow}"`);
        }
      }

      for (const row of outputRows) {
        let iconBtnCount = 0;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          const el = n as HTMLElement;
          n = walker.nextNode();
          if (el.tagName !== 'BUTTON' || !isVisible(el)) continue;
          const text = (el.innerText ?? el.textContent ?? '').trim();
          if (text.length === 0) iconBtnCount += 1;
        }
        if (iconBtnCount >= 3) {
          problems.push(
            `output row "${(row.textContent ?? '').trim().slice(0, 40)}" renders ${iconBtnCount} inline icon-only buttons (must be < 3)`,
          );
        }
      }

      return problems;
    },
    {
      statusId: TID.entityStatusBadge,
      categoryId: TID.categoryText,
      actorId: TID.actorChip,
      gateBandId: TID.gateBand,
      outputId: TID.outputItem,
      channelCardId: TID.channelCard,
      sectionCardId: TID.sectionCard,
      headerMetaId: TID.channelHeaderMeta,
      requireDetail: expectDetailTokens,
      isReducedMotion: reducedMotion,
    },
  );

  expect(
    issues,
    `[oracle:expectTokenForms] ${label}: token-form violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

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

export interface EntityProfileHeaderOptions {
  channelName: string;
  expectedDescription?: string;
  expectedFieldLabels?: readonly string[];
  unsetFieldLabel?: string;
  checkOverflowDeleteMenu?: boolean;
}

/**
 * 16. Entity profile header (`[UIC-H5]`, `REQ-channel-033.S1..S3`, `RULE-entity-profile`):
 * Verifies avatar initials tile, single `<h1>`, single dot-form `EntityStatusBadge`, `CategoryText`
 * meta line (never a niche `Badge`), read-only description, every entity-level custom field shown
 * directly in the profile header (`Not set · Add value` focuses that row's `Value` input inside
 * `Edit channel`, `(i)` opens `TID.infoTipPopover`), zero legacy `Description`/`Custom fields`
 * cards, and `Delete channel…` moved inside the header `⋯` menu with in-place confirmation.
 */
export async function expectEntityProfileHeader(
  page: Page,
  label: string,
  options: EntityProfileHeaderOptions,
): Promise<void> {
  const {
    channelName,
    expectedDescription,
    expectedFieldLabels = [],
    unsetFieldLabel,
    checkOverflowDeleteMenu = false,
  } = options;

  const heading = page.getByRole(UI.channelDetailHeading(channelName).role, {
    level: 1,
    name: UI.channelDetailHeading(channelName).name,
  });
  await expect(heading, `[oracle:expectEntityProfileHeader] ${label}: h1 missing`).toBeVisible();

  await expect(
    page.getByTestId(TID.entityStatusBadge),
    `[oracle:expectEntityProfileHeader] ${label}: expected exactly one EntityStatusBadge`,
  ).toHaveCount(1);

  const headerMeta = page.getByTestId(TID.channelHeaderMeta);
  await expect(headerMeta).toBeVisible();
  expect(
    await headerMeta.getByTestId(TID.categoryText).count(),
    `[oracle:expectEntityProfileHeader] ${label}: channelHeaderMeta must use CategoryText items`,
  ).toBeGreaterThanOrEqual(1);

  // Zero legacy cards on detail page.
  await expect(
    page.getByRole('heading', { name: 'Description & channel values' }),
    `[oracle:expectEntityProfileHeader] ${label}: legacy Description card must be absent`,
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Custom fields' }),
    `[oracle:expectEntityProfileHeader] ${label}: legacy Custom fields card must be absent`,
  ).toHaveCount(0);

  if (expectedDescription) {
    await expect(page.getByText(expectedDescription).first()).toBeVisible();
  }

  // Every expected channel field is directly visible in the profile header (never collapsed).
  const profileItems = page.getByTestId(TID.profileFieldItem);
  if (expectedFieldLabels.length > 0) {
    await expect(profileItems).toHaveCount(expectedFieldLabels.length);
    for (const fieldLabel of expectedFieldLabels) {
      await expect(profileItems.filter({ hasText: fieldLabel }).first()).toBeVisible();
    }
    const firstInfo = UI.profileFieldInfoButton(expectedFieldLabels[0]!);
    const infoBtn = page.getByRole(firstInfo.role, { name: firstInfo.name });
    await expect(infoBtn).toBeVisible();
    await infoBtn.click();
    const popover = page.getByTestId(TID.infoTipPopover);
    await expect(popover).toBeVisible();
    await expectLayersInViewport(page, `${label} :: profile field InfoTip`);
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
  }

  // Header actions at rest: single Edit channel + overflow ⋯ menu, no visible Delete channel button.
  await expect(
    page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
  ).toBeVisible();
  const moreBtn = page.getByRole(UI.moreChannelActionsButton.role, {
    name: UI.moreChannelActionsButton.name,
  });
  await expect(moreBtn).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete channel' })).toHaveCount(0);

  if (unsetFieldLabel) {
    const addValueId = UI.addFieldValueButton(unsetFieldLabel);
    const addValueBtn = page.getByRole(addValueId.role, { name: addValueId.name });
    await expect(addValueBtn).toBeVisible();
    await addValueBtn.click();
    const modal = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
    await expect(modal).toBeVisible();
    const valueInputId = UI.attributeValueInput(unsetFieldLabel);
    await expect(
      modal.getByRole(valueInputId.role, { name: valueInputId.name }),
      `[oracle:expectEntityProfileHeader] ${label}: Add value did not focus "${unsetFieldLabel}" Value input`,
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  }

  if (checkOverflowDeleteMenu) {
    await moreBtn.click();
    const deleteItem = page.getByRole(UI.deleteChannelMenuItem.role, {
      name: UI.deleteChannelMenuItem.name,
    });
    await expect(deleteItem).toBeVisible();
    await deleteItem.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    const cancelBtn = page.getByRole(UI.cancelDeleteButton.role, {
      name: UI.cancelDeleteButton.name,
    });
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    await expect(moreBtn).toBeVisible();
  }
}

export interface MinFontSizeOptions {
  /** Smallest allowed computed `font-size` in px (`docs/ui-guide.md` §12.1: `12.5`). */
  minPx?: number;
}

/**
 * 17. Type floor (`REQ-channel-036.S4`, ui-guide §12.1 "Nothing under 12.5px"): every visible
 * element that carries its own text (meta, legend, step counts, gate bands, `SegmentedControl`
 * labels, table headers, footer counts, badges) renders at a computed `font-size >= minPx`.
 * Visually-hidden text (screen-reader only) is skipped; form-control values are not text nodes.
 */
export async function expectMinFontSize(
  page: Page,
  label: string,
  options: MinFontSizeOptions = {},
): Promise<void> {
  const minPx = options.minPx ?? 12.5;

  const issues = await page.evaluate(
    ({ floor }) => {
      const problems: string[] = [];
      const seen = new Set<string>();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;

        let text = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) text += child.textContent ?? '';
        }
        text = text.trim();
        if (text.length === 0) continue;

        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const cs = window.getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath.includes('inset(50%)')) continue;
        let hiddenAncestor = false;
        for (let a: HTMLElement | null = el.parentElement; a; a = a.parentElement) {
          const acs = window.getComputedStyle(a);
          if (acs.display === 'none' || acs.visibility === 'hidden' || acs.opacity === '0') {
            hiddenAncestor = true;
            break;
          }
        }
        if (hiddenAncestor) continue;

        const size = Number.parseFloat(cs.fontSize);
        if (size + 0.01 < floor) {
          const key = `${text.slice(0, 40)}|${cs.fontSize}`;
          if (seen.has(key)) continue;
          seen.add(key);
          problems.push(`"${text.slice(0, 60)}" renders at ${cs.fontSize} (< ${floor}px)`);
        }
      }
      return problems;
    },
    { floor: minPx },
  );

  expect(
    issues,
    `[oracle:expectMinFontSize] ${label}: ${issues.length} text element(s) under the ${minPx}px type floor:\n${issues.join('\n')}`,
  ).toEqual([]);
}

export interface ProfileIdentityFitsOptions {
  channelName: string;
  /** Minimum share of the header width the identity column takes (default `0.5`). */
  minShare?: number;
  /** Maximum number of lines the `<h1>` may wrap to (default `1`, for a two-word name). */
  maxHeadingLines?: number;
}

/**
 * 18. Profile header identity column (`REQ-channel-033.S4`): the identity column (the box holding
 * the `<h1>` and `TID.channelHeaderMeta`) takes at least `minShare` of the header (the box that also
 * holds `Edit channel`), and the `<h1>` wraps to at most `maxHeadingLines` lines. Round 3 review:
 * at 768 the actions sat beside a 154px identity column, breaking "Ledger / Lane".
 */
export async function expectProfileIdentityFits(
  page: Page,
  label: string,
  options: ProfileIdentityFitsOptions,
): Promise<void> {
  const { channelName, minShare = 0.5, maxHeadingLines = 1 } = options;
  const headingId = UI.channelDetailHeading(channelName);
  const heading = page.getByRole(headingId.role, { level: 1, name: headingId.name });
  await expect(heading, `[oracle:expectProfileIdentityFits] ${label}: h1 missing`).toBeVisible();
  const editButton = page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });
  await expect(editButton).toBeVisible();
  const editHandle = await editButton.elementHandle();

  const result = await heading.evaluate(
    (h1, { edit, metaId }) => {
      const meta = document.querySelector(`[data-testid="${metaId}"]`);
      let identity: HTMLElement | null = h1.parentElement;
      while (identity && !(meta && identity.contains(meta))) identity = identity.parentElement;
      let header: HTMLElement | null = identity;
      while (header && !(edit && header.contains(edit))) header = header.parentElement;

      const range = document.createRange();
      range.selectNodeContents(h1);
      const tops: number[] = [];
      for (const r of range.getClientRects()) {
        if (r.width <= 0 || r.height <= 0) continue;
        if (!tops.some((t) => Math.abs(t - r.top) <= 2)) tops.push(r.top);
      }
      return {
        identityWidth: identity ? identity.getBoundingClientRect().width : null,
        headerWidth: header ? header.getBoundingClientRect().width : null,
        headingLines: tops.length,
      };
    },
    { edit: editHandle, metaId: TID.channelHeaderMeta },
  );

  expect(
    result.identityWidth,
    `[oracle:expectProfileIdentityFits] ${label}: identity column (h1 + meta) not found`,
  ).not.toBeNull();
  expect(
    result.headerWidth,
    `[oracle:expectProfileIdentityFits] ${label}: header box holding Edit channel not found`,
  ).not.toBeNull();
  expect(
    result.identityWidth!,
    `[oracle:expectProfileIdentityFits] ${label}: identity column is ${result.identityWidth}px of a ${result.headerWidth}px header (< ${minShare * 100}%)`,
  ).toBeGreaterThanOrEqual(result.headerWidth! * minShare);
  expect(
    result.headingLines,
    `[oracle:expectProfileIdentityFits] ${label}: h1 "${channelName}" wraps to ${result.headingLines} lines (max ${maxHeadingLines})`,
  ).toBeLessThanOrEqual(maxHeadingLines);
}

export interface StepFoldOptions {
  /** Step id (`script`, `assembly`, …) for `TID.stepTimelineItem`. */
  step: string;
  /** The visible fold toggle of that step (`UI.showMoreStepOutputsButton` / `showLessStepOutputsButton`). */
  toggle: Locator;
  /** Maximum lines the gate band text may wrap to (e.g. `2` at 375). */
  maxBandLines?: number;
}

/**
 * 19. Step fold vs gate band (`REQ-channel-030.S7`): the fold toggle sits on its own line above the
 * step's `TID.gateBand` (toggle bottom <= band top), the band is as wide as the step's output rows
 * (`±2px`), and optionally the band text wraps to at most `maxBandLines`. Round 3 review: the toggle
 * shared a row with the band and squeezed it to 4 lines at 375.
 */
export async function expectStepFoldAboveGateBand(
  page: Page,
  label: string,
  options: StepFoldOptions,
): Promise<void> {
  const { step, toggle, maxBandLines } = options;
  const stepItem = page.getByTestId(TID.stepTimelineItem(step));
  const band = stepItem.getByTestId(TID.gateBand);
  const firstRow = stepItem.getByTestId(TID.outputItem).first();
  await expect(
    toggle,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} toggle`,
  ).toBeVisible();
  await expect(
    band,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} gate band`,
  ).toBeVisible();
  await expect(firstRow).toBeVisible();

  const toggleBox = (await toggle.boundingBox())!;
  const bandBox = (await band.boundingBox())!;
  const rowBox = (await firstRow.boundingBox())!;

  expect(
    toggleBox.y + toggleBox.height,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} fold toggle (bottom ${(toggleBox.y + toggleBox.height).toFixed(1)}px) is not above the gate band (top ${bandBox.y.toFixed(1)}px)`,
  ).toBeLessThanOrEqual(bandBox.y + 1);
  expect(
    bandBox.width,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} gate band is ${bandBox.width.toFixed(1)}px wide, rows are ${rowBox.width.toFixed(1)}px (band must be full width)`,
  ).toBeGreaterThanOrEqual(rowBox.width - 2);

  if (maxBandLines !== undefined) {
    const lines = await band.evaluate((el) => {
      const tops: number[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n = walker.nextNode();
      while (n) {
        if ((n.textContent ?? '').trim().length > 0) {
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            if (r.width <= 0 || r.height <= 0) continue;
            if (!tops.some((t) => Math.abs(t - r.top) <= 2)) tops.push(r.top);
          }
        }
        n = walker.nextNode();
      }
      return tops.length;
    });
    expect(
      lines,
      `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} gate band wraps to ${lines} lines (max ${maxBandLines})`,
    ).toBeLessThanOrEqual(maxBandLines);
  }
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
