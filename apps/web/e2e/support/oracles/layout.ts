import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID, UI } from '../../../src/shared/ui/lib/test-ids.js';
import { isBelowSm } from '../contexts.js';

/**
 * Layout and geometry quality oracles (`docs/testing-guide.md` §11): document reflow, clipped
 * text, mobile touch-target floors, header alignment, card heights, and the type-size floor.
 * Every oracle locates elements strictly through ARIA roles, registered `TID.*` / `UI.*` values,
 * or DOM TreeWalker / attribute inspection — never CSS classes, id selectors, positional
 * pseudo-classes, or bare tag selectors.
 */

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
 * interactive control (including `[tabindex="0"]` stops) has bounding-box height >= 44px AND
 * width >= 44px.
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

  // Also check `[tabindex="0"]` non-button focus stops (e.g. ClickableCard.Layer, status pills).
  const tabindexFailures = await page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const el = node as HTMLElement;
      node = walker.nextNode();
      if (el.getAttribute('tabindex') !== '0') continue;
      const role = el.getAttribute('role');
      if (
        el.tagName === 'BUTTON' ||
        el.tagName === 'A' ||
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        (role && ['button', 'link', 'combobox', 'textbox', 'tab', 'menuitem'].includes(role))
      ) {
        continue;
      }
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.height < 43.5 || r.width < 43.5) {
        const name = (
          el.getAttribute('aria-label')?.trim() ||
          el.textContent?.trim() ||
          el.getAttribute('data-testid') ||
          el.tagName.toLowerCase()
        ).slice(0, 50);
        out.push(
          `[tabindex="0"] "${name}" (<${el.tagName.toLowerCase()}>) is ${Math.round(r.width)}x${Math.round(r.height)}px (must be >= 44x44px below sm)`,
        );
      }
    }
    return out;
  });
  failures.push(...tabindexFailures);

  expect(
    failures,
    `[oracle:expectTouchTargets44] ${label}: undersized controls below sm:\n${failures.join('\n')}`,
  ).toEqual([]);
}

/**
 * Attribute-table long field-name readability (`[UIC-B2]` `[UIC-B3]` `[UIC-H6]`):
 * WRAP-only invariant (owner decision 2026-12-03): every visible `AttributeTable` `Field name`
 * input (`UI.attributeNameInput` inside active `TID.attributeRow`) must wrap and auto-grow so
 * the full field name stays readable without horizontal clipping (`scrollWidth <= clientWidth`)
 * or hidden overflow. Tooltip/`title` cues are NOT accepted as a substitute.
 */
export async function expectAttributeLabelsReadable(page: Page, label: string): Promise<void> {
  const issues = await page.evaluate(
    ({ rowTestId, nameLabel }) => {
      const problems: string[] = [];
      for (const row of document.querySelectorAll(`[data-testid="${rowTestId}"]`)) {
        if (row.getAttribute('data-state') === 'removed') continue;
        const input = row.querySelector(`[aria-label="${nameLabel}"]`) as
          HTMLInputElement | HTMLTextAreaElement | null;
        if (!input) continue;
        const cs = window.getComputedStyle(input);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = input.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;

        const value = input.value.trim();
        if (value.length === 0) continue;

        const tag = input.tagName.toLowerCase();
        if (input.scrollWidth > input.clientWidth) {
          problems.push(
            `attribute field name "${value}" overflows horizontally inside <${tag}> (scrollWidth=${input.scrollWidth}px > clientWidth=${input.clientWidth}px)`,
          );
        }
        if (input.scrollHeight > input.clientHeight + 2) {
          problems.push(
            `attribute field name "${value}" overflows vertically inside <${tag}> (scrollHeight=${input.scrollHeight}px > clientHeight=${input.clientHeight}px)`,
          );
        }
        if (cs.textOverflow === 'ellipsis') {
          problems.push(
            `attribute field name "${value}" uses text-overflow: ellipsis inside <${tag}> instead of wrapping`,
          );
        }
        if (cs.whiteSpace === 'nowrap') {
          problems.push(
            `attribute field name "${value}" uses white-space: nowrap inside <${tag}> instead of wrapping`,
          );
        }
        if (
          input.tagName === 'TEXTAREA' &&
          !input.hasAttribute('data-no-overflow') &&
          (cs.overflowX === 'hidden' ||
            cs.overflowX === 'clip' ||
            cs.overflowY === 'hidden' ||
            cs.overflowY === 'clip')
        ) {
          problems.push(
            `attribute field name "${value}" sets hidden/clipped overflow on <textarea> (overflow-x: ${cs.overflowX}, overflow-y: ${cs.overflowY})`,
          );
        }

        // Reject hidden/clipped overflow or bounding-box clipping on cell/row containers inside the row.
        for (let ancestor = input.parentElement; ancestor; ancestor = ancestor.parentElement) {
          const acs = window.getComputedStyle(ancestor);
          const ar = ancestor.getBoundingClientRect();
          const clipsBox =
            ar.width > 0 &&
            (r.right > ar.right + 1 ||
              r.left < ar.left - 1 ||
              r.bottom > ar.bottom + 1 ||
              r.top < ar.top - 1);
          if (
            acs.overflowX === 'hidden' ||
            acs.overflowX === 'clip' ||
            acs.overflowY === 'hidden' ||
            acs.overflowY === 'clip' ||
            clipsBox
          ) {
            problems.push(
              `attribute field name "${value}" container clips overflow (overflow-x: ${acs.overflowX}, overflow-y: ${acs.overflowY})`,
            );
            break;
          }
          if (ancestor === row) break;
        }
      }
      return problems;
    },
    { rowTestId: TID.attributeRow, nameLabel: UI.attributeNameInput.name },
  );

  expect(
    issues,
    `[oracle:expectAttributeLabelsReadable] ${label}: clipped or non-wrapping attribute field label(s):\n${issues.join('\n')}`,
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
