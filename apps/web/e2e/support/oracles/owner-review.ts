import { expect, type Locator, type Page } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

async function visibleControls(page: Page): Promise<Locator[]> {
  const controls: Locator[] = [];
  for (const role of [
    'button',
    'link',
    'radio',
    'tab',
    'menuitem',
    'textbox',
    'combobox',
  ] as const) {
    const matches = page.getByRole(role);
    for (let i = 0; i < (await matches.count()); i += 1) {
      const item = matches.nth(i);
      if (await item.isVisible()) controls.push(item);
    }
  }
  const badges = page.getByTestId(TID.entityStatusBadge);
  for (let i = 0; i < (await badges.count()); i += 1) {
    const badge = badges.nth(i);
    if (await badge.isVisible()) controls.push(badge);
  }
  const cards = page.getByTestId(TID.channelCard);
  for (let i = 0; i < (await cards.count()); i += 1) {
    const card = cards.nth(i);
    if (await card.isVisible()) controls.push(card);
  }
  return controls;
}

/** Hover without focusing or clicking must never create a tooltip or popover. */
export async function expectNoHoverOnlyLayers(page: Page, label: string): Promise<void> {
  for (const control of await visibleControls(page)) {
    await page.mouse.move(0, 0);
    const before =
      (await page.getByRole('tooltip').count()) +
      (await page.getByRole('dialog').count()) +
      (await page.getByTestId(TID.infoTipPopover).count()) +
      (await page.getByTestId(TID.statusRefusalPopover).count());
    await control.hover();
    // The current tooltip delay is 350ms; observe beyond it, without focusing or clicking.
    await page.waitForTimeout(400);
    const after =
      (await page.getByRole('tooltip').count()) +
      (await page.getByRole('dialog').count()) +
      (await page.getByTestId(TID.infoTipPopover).count()) +
      (await page.getByTestId(TID.statusRefusalPopover).count());
    const name = await control.getAttribute('aria-label');
    expect(after, `[oracle:expectNoHoverOnlyLayers] ${label}: hover on ${name ?? 'control'}`).toBe(
      before,
    );
  }
}

/** Hover may change colour, but not geometry, animation, transition or shadow. */
export async function expectHoverColourOnly(page: Page, label: string): Promise<void> {
  for (const control of await visibleControls(page)) {
    const style = () =>
      control.evaluate((el) => {
        const css = getComputedStyle(el);
        return {
          transform: css.transform,
          animation: css.animationName,
          shadow: css.boxShadow,
          transition: css.transitionProperty,
          duration: css.transitionDuration,
        };
      });
    await page.mouse.move(0, 0);
    const before = await style();
    await control.hover();
    const after = await style();
    const name = await control.getAttribute('aria-label');
    const prefix = `[oracle:expectHoverColourOnly] ${label}: ${name ?? 'control'}`;
    expect(after.transform, `${prefix} transform`).toBe(before.transform);
    expect(after.animation, `${prefix} animation`).toBe(before.animation);
    expect(after.shadow, `${prefix} shadow`).toBe(before.shadow);
    const durations = after.duration.split(',').map((value) => Number.parseFloat(value));
    expect(
      durations.every((duration) => duration === 0),
      `${prefix} transition properties: ${after.transition}`,
    ).toBe(true);
  }
}

/** Only the document and the designated modal viewport root may scroll vertically. */
export async function expectNoInnerScrollbars(page: Page, label: string): Promise<void> {
  const issues = await page.evaluate((modalRootId) => {
    const result: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const el = node as HTMLElement;
      node = walker.nextNode();
      if (el === document.scrollingElement || el.dataset.testid === modalRootId) continue;
      const css = getComputedStyle(el);
      // An open full-height `Drawer` scrolls its own dialog root, exactly as `EditorModal`'s
      // `Modal.Content` root does (`RULE-fade-clamp`): the layer itself is the designated viewport
      // root, never a list or cell inside it.
      const box = el.getBoundingClientRect();
      const isFullHeightDialog =
        el.getAttribute('role') === 'dialog' && box.height >= window.innerHeight - 2;
      if (isFullHeightDialog) continue;
      if (
        box.height > 0 &&
        ['auto', 'scroll'].includes(css.overflowY) &&
        el.scrollHeight > el.clientHeight
      ) {
        result.push(
          `${el.getAttribute('data-testid') ?? el.getAttribute('role') ?? el.tagName}: ${el.scrollHeight} > ${el.clientHeight}`,
        );
      }
    }
    return result;
  }, TID.modalViewportRoot);
  expect(issues, `[oracle:expectNoInnerScrollbars] ${label}: ${issues.join('; ')}`).toEqual([]);
}

/** All visible, collapsed desktop attribute-row cells have equal-height aligned content. */
export async function expectRowCellsCentred(page: Page, label: string): Promise<void> {
  const rows = page.getByTestId(TID.attributeRow);
  const problems: string[] = [];
  for (let i = 0; i < (await rows.count()); i += 1) {
    const row = rows.nth(i);
    if (!(await row.isVisible()) || (await row.getAttribute('data-expanded')) === 'true') continue;
    const cells = row.getByRole('cell');
    const dimensions = await cells.evaluateAll((elements) =>
      elements.map((cell) => {
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_ELEMENT);
        let child = walker.nextNode() as HTMLElement | null;
        let content: HTMLElement = cell as HTMLElement;
        while (child) {
          if (child.getBoundingClientRect().height === 0) {
            child = walker.nextNode() as HTMLElement | null;
            continue;
          }
          if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(child.tagName)) {
            content = child;
            break;
          }
          if (child.childNodes.length === 1 && child.firstChild?.nodeType === Node.TEXT_NODE) {
            content = child;
            break;
          }
          child = walker.nextNode() as HTMLElement | null;
        }
        const rect = content.getBoundingClientRect();
        return { centre: rect.top + rect.height / 2, height: cell.getBoundingClientRect().height };
      }),
    );
    if (dimensions.length < 2) continue;
    const centres = dimensions.map((item) => item.centre);
    const heights = dimensions.map((item) => item.height);
    if (
      Math.max(...centres) - Math.min(...centres) > 1 ||
      Math.max(...heights) - Math.min(...heights) > 1
    ) {
      problems.push(`row ${i + 1}: ${JSON.stringify(dimensions)}`);
    }
  }
  expect(problems, `[oracle:expectRowCellsCentred] ${label}: ${problems.join('; ')}`).toEqual([]);
}

/** Channel detail omits output and review counts and counted disclosure labels. */
export async function expectNoCounts(page: Page, label: string): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  expect(text, `[oracle:expectNoCounts] ${label}`).not.toMatch(
    /\b\d+\s+(?:outputs?|fields?)\b|\breview pauses?\b|\bshow\s+\d+\s+more\b/i,
  );
}
