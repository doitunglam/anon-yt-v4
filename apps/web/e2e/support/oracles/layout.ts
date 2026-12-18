import type { Locator, Page } from '@playwright/test';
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

        // `text-overflow: ellipsis` only paints on a block container: on a flex or grid box the text
        // is an anonymous item and is cut hard mid-letter, so it is not an intentional clamp there.
        const blockContainer = !/(^|-)(flex|grid)$/.test(cs.display);
        const intentionallyClamped =
          (cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '0') ||
          (cs.textOverflow === 'ellipsis' && blockContainer);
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
 * Proves a resting attribute cell paints a real ellipsis, not a CSS rule that never renders.
 *
 * Round 7 F4: the resting cells were `<textarea>`s styled with `text-overflow: ellipsis`. Chrome 120
 * (the BackstopJS image) paints no ellipsis on a textarea, so the capture showed a hard cut ("Who
 * every episode is writt") while the computed style said `ellipsis` — a test that read only the
 * computed property passed on a broken page. This asserts the element that *paints* the line:
 *
 * - the painted line (`TID.attributeCellText`) is not a form control (whose `text-overflow` is
 *   non-standard) and computes `text-overflow: ellipsis` with `overflow: hidden` + `nowrap`;
 * - the painted text is the control's own value (or its placeholder when empty);
 * - the control's text is transparent, so the captured pixels are the painted line, not a clipped
 *   control underneath;
 * - and, when the value is wider than the cell, the painted line really overflows, so the ellipsis
 *   is in play. The control keeps its `scrollWidth`/`clientWidth` overflow as measured before.
 *
 * It also returns the painted line's overflow so a caller can assert the long value itself clips.
 */
export async function expectPaintedEllipsis(
  control: Locator,
  label: string,
): Promise<{ scrollWidth: number; clientWidth: number }> {
  const cell = control.locator('xpath=ancestor::*[@role="cell"][1]');
  const resting = cell.getByTestId(TID.attributeCellText);
  await expect(
    resting,
    `[attribute:ellipsis] ${label}: the cell paints no resting text line`,
  ).toHaveCount(1);
  const metrics = await control.evaluate((input, cellTextId) => {
    const cellEl = input.closest('[role="cell"]') as HTMLElement | null;
    const painted = cellEl?.querySelector(`[data-testid="${cellTextId}"]`) as HTMLElement | null;
    const inputEl = input as HTMLTextAreaElement;
    if (!painted) return null;
    const paintedStyle = getComputedStyle(painted);
    const inputStyle = getComputedStyle(inputEl);
    const rect = painted.getBoundingClientRect();
    /** A nowrap painted line collapses runs of whitespace, and a list value keeps newlines. */
    const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();
    return {
      paintedTag: painted.tagName.toLowerCase(),
      paintedDisplay: paintedStyle.display,
      paintedVisibility: paintedStyle.visibility,
      paintedHeight: rect.height,
      textOverflow: paintedStyle.textOverflow,
      overflowX: paintedStyle.overflowX,
      whiteSpace: paintedStyle.whiteSpace,
      paintedText: collapse(painted.textContent ?? ''),
      expectedText: collapse(inputEl.value || inputEl.placeholder),
      controlColour: inputStyle.color,
      scrollWidth: painted.scrollWidth,
      clientWidth: painted.clientWidth,
      controlScrollWidth: inputEl.scrollWidth,
      controlClientWidth: inputEl.clientWidth,
    };
  }, TID.attributeCellText);
  expect(metrics, `[attribute:ellipsis] ${label}: no resting text line to measure`).not.toBeNull();
  const m = metrics!;
  // A hidden line still computes the right properties, so prove it is really painted first: that is
  // exactly the shape of round 7 F4, where a correct-looking rule painted nothing.
  expect(
    m.paintedDisplay,
    `[attribute:ellipsis] ${label}: the resting text line is painted (display: ${m.paintedDisplay})`,
  ).not.toBe('none');
  expect(
    m.paintedVisibility,
    `[attribute:ellipsis] ${label}: the resting text line is visible`,
  ).not.toBe('hidden');
  expect(
    m.paintedHeight,
    `[attribute:ellipsis] ${label}: the resting text line occupies the cell's line box`,
  ).toBeGreaterThan(8);
  expect(
    ['textarea', 'input', 'select'],
    `[attribute:ellipsis] ${label}: the ellipsis is painted on <${m.paintedTag}>, where text-overflow is not standard`,
  ).not.toContain(m.paintedTag);
  expect(m.textOverflow, `[attribute:ellipsis] ${label}: painted line computes an ellipsis`).toBe(
    'ellipsis',
  );
  expect(m.overflowX, `[attribute:ellipsis] ${label}: painted line clips its overflow`).toBe(
    'hidden',
  );
  expect(m.whiteSpace, `[attribute:ellipsis] ${label}: painted line stays on one line`).toBe(
    'nowrap',
  );
  expect(m.paintedText, `[attribute:ellipsis] ${label}: painted line shows the cell value`).toBe(
    m.expectedText,
  );
  // The pixels must be the painted line's, not a clipped control painted underneath it.
  expect(
    isTransparentColour(m.controlColour),
    `[attribute:ellipsis] ${label}: the control keeps its text transparent under the painted line (got ${m.controlColour})`,
  ).toBe(true);
  expect(
    m.controlScrollWidth,
    `[attribute:ellipsis] ${label}: a clipped cell must keep its text available to the control`,
  ).toBeGreaterThan(m.controlClientWidth);
  return { scrollWidth: m.scrollWidth, clientWidth: m.clientWidth };
}

/** `transparent` computes to `rgba(0, 0, 0, 0)`; either spelling means "paints no text". */
export function isTransparentColour(colour: string): boolean {
  const value = colour.replace(/\s+/g, '');
  return value === 'transparent' || value === 'rgba(0,0,0,0)';
}

/**
 * Attribute cells rest on one line with overflow-only ellipsis and no fade, in **every** text cell
 * of the row (`Name`, `Description`, and `Value` in channel mode; `Name` and `Description` beside
 * the `Asked when` / `Filled by` selects in series/episode mode). Editing rows expose the complete
 * value without clipping or an inner scrollbar.
 *
 * The ellipsis is proved on the element that **paints** it: the resting text line
 * (`TID.attributeCellText`) must be a plain text element (never a `textarea`/`input`, whose
 * `text-overflow` is non-standard and painted nothing in Chrome 120 — the BackstopJS image), must
 * carry `text-overflow: ellipsis` + `overflow: hidden` + `nowrap`, must paint the cell's own value,
 * and — when the value is wider than the cell — must actually overflow (`scrollWidth >
 * clientWidth`), so the ellipsis is in play rather than a rule that never triggers. A computed
 * `text-overflow` on a control that paints nothing is exactly the defect this catches (round 7 F4).
 *
 * The owner's round-6 report was a fade on any cell, so this walks every text input of a row rather
 * than only `Name`: a mask, gradient or a second line on `Description`/`Value` alone is the same
 * defect, and it is checked in both the channel and the series/episode attribute-table modes.
 */
export async function expectAttributeLabelsReadable(page: Page, label: string): Promise<void> {
  const issues = await page.evaluate(
    ({ rowId, cellTextId }) => {
      const problems: string[] = [];
      const rows = [...document.querySelectorAll(`[data-testid="${rowId}"]`)].filter(
        (row) => row.getAttribute('data-state') !== 'removed',
      );
      /** Tags whose `text-overflow` is not standard: an ellipsis rule there may paint nothing. */
      const formControlTags = new Set(['TEXTAREA', 'INPUT', 'SELECT']);
      for (const row of rows) {
        const rowExpanded = row.getAttribute('data-expanded') === 'true';
        const cells = [...row.querySelectorAll('[role="cell"]')];
        let textCells = 0;
        for (const cell of cells) {
          // Attribute cells are the labelled textareas of the row (name, description, value).
          const input = [...cell.querySelectorAll<HTMLTextAreaElement>('[aria-label]')].find(
            (element) =>
              element.tagName === 'TEXTAREA' && element.getBoundingClientRect().height > 0,
          );
          if (!input) continue;
          textCells += 1;
          const field = input.getAttribute('aria-label') ?? 'unnamed cell';
          const resting = cell.querySelector(`[data-testid="${cellTextId}"]`);
          const expanded = rowExpanded || document.activeElement === input;

          if (expanded) {
            // Edit mode paints the textarea itself: the full value must fit, not stay clipped.
            if (!resting || getComputedStyle(resting).display === 'none') {
              const overflowsX = input.scrollWidth > input.clientWidth + 1;
              const overflowsY = input.scrollHeight > input.clientHeight + 2;
              if (overflowsX || overflowsY) {
                problems.push(`expanded "${field}" ("${input.value}") remains clipped`);
              }
            } else {
              problems.push(`expanded "${field}" still paints a resting text line`);
            }
            continue;
          }

          // Resting: the cell is one line of text painted by the resting text element.
          const inputStyle = getComputedStyle(input);
          const line = Number.parseFloat(inputStyle.lineHeight);
          const contentHeight =
            input.clientHeight -
            Number.parseFloat(inputStyle.paddingTop) -
            Number.parseFloat(inputStyle.paddingBottom);
          if (Number.isFinite(line) && contentHeight > line + 6) {
            problems.push(
              `resting "${field}" ("${input.value}") exceeds one line (${contentHeight}px vs ${line}px)`,
            );
          }

          if (!resting) {
            problems.push(
              `resting "${field}" ("${input.value}") has no painted text line (${cellTextId})`,
            );
            continue;
          }
          if (getComputedStyle(resting).display === 'none') {
            problems.push(`resting "${field}" paints no text line (display: none)`);
            continue;
          }
          if (formControlTags.has(resting.tagName)) {
            problems.push(
              `resting "${field}" paints its ellipsis on <${resting.tagName.toLowerCase()}>, where text-overflow is not standard`,
            );
          }
          const textStyle = getComputedStyle(resting);
          const supportsEllipsis = textStyle.textOverflow === 'ellipsis';
          const clipsToLine =
            (textStyle.overflowX === 'hidden' || textStyle.overflow === 'hidden') &&
            textStyle.whiteSpace === 'nowrap';
          if (!supportsEllipsis || !clipsToLine) {
            problems.push(
              `resting "${field}" paints a hard cut (text-overflow=${textStyle.textOverflow}, overflow-x=${textStyle.overflowX}, white-space=${textStyle.whiteSpace})`,
            );
          }
          const painted = (resting.textContent ?? '').replace(/\s+/g, ' ').trim();
          const expected = (input.value || input.placeholder).replace(/\s+/g, ' ').trim();
          if (painted !== expected) {
            problems.push(
              `resting "${field}" paints "${painted}" instead of its value "${expected}"`,
            );
          }
          if (resting.scrollWidth > resting.clientWidth + 1 && !supportsEllipsis) {
            problems.push(
              `truncated "${field}" ("${input.value}") overflows its painted line without an ellipsis`,
            );
          }
          // The resting line must paint the text, not leave it to the control underneath (which
          // Chrome 120 cuts with nothing at all): the control's own text stays transparent.
          const controlColour = inputStyle.color.replace(/\s+/g, '');
          const controlPaintsText =
            controlColour !== 'transparent' && controlColour !== 'rgba(0,0,0,0)';
          if (controlPaintsText) {
            problems.push(
              `resting "${field}" ("${input.value}") paints its text through the control (${inputStyle.color}) under the resting line`,
            );
          }
          // No fade: on the painted line, the control it covers, the cell, or any ancestor up to the
          // row. The control is included because edit mode paints the textarea itself, so a mask on
          // it is a real fade on the owner's text even while the resting line covers it.
          for (const start of [resting, input]) {
            for (
              let node: Element | null = start;
              node && row.contains(node);
              node = node.parentElement
            ) {
              const base = getComputedStyle(node);
              const before = getComputedStyle(node, '::before');
              const after = getComputedStyle(node, '::after');
              if (
                base.maskImage !== 'none' ||
                before.maskImage !== 'none' ||
                after.maskImage !== 'none' ||
                before.backgroundImage.includes('gradient') ||
                after.backgroundImage.includes('gradient')
              ) {
                problems.push(`resting "${field}" ("${input.value}") has a fade or mask`);
                break;
              }
            }
          }
        }
        // Every field row shows at least Name and Description as resting text cells.
        if (textCells < 2) {
          problems.push(
            `row has ${textCells} visible text cell(s); expected at least Name and Description`,
          );
        }
      }
      return problems;
    },
    { rowId: TID.attributeRow, cellTextId: TID.attributeCellText },
  );
  expect(issues, `[oracle:expectAttributeLabelsReadable] ${label}: ${issues.join('; ')}`).toEqual(
    [],
  );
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
