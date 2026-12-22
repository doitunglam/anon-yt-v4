import { expect, type ElementHandle, type Page } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/** One control the oracle found, with what it was when it was captured. */
interface CapturedControl {
  handle: ElementHandle<Element>;
  /** Its accessible name at capture time, for the failure message. */
  name: string;
  /**
   * Whether it was inside a live toast. A toast closes itself, so its own dismiss control can leave
   * the page mid-run and has nothing left to prove; any other control that detaches is a finding.
   */
  inToast: boolean;
}

/**
 * Every control the pointer can reach, captured as element handles rather than index-based
 * locators. A locator like `getByRole('button').nth(11)` is resolved again at hover time, so any
 * control that appears or disappears in between would shift the list and the oracle would wait
 * forever for an index that no longer exists.
 */
async function capturedControls(page: Page): Promise<CapturedControl[]> {
  const captured: CapturedControl[] = [];

  const toastItem = `[data-testid="${TID.toastItem}"]`;
  const capture = async (handle: ElementHandle<Element> | null): Promise<void> => {
    if (!handle) return;
    const [name, inToast] = await handle.evaluate(
      (el, selector) => [
        (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 60),
        el.closest(selector) !== null,
      ],
      toastItem,
    );
    captured.push({ handle, name, inToast });
  };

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
      if (!(await item.isVisible())) continue;
      await capture(await item.elementHandle());
    }
  }
  const badges = page.getByTestId(TID.entityStatusBadge);
  for (let i = 0; i < (await badges.count()); i += 1) {
    const badge = badges.nth(i);
    if (!(await badge.isVisible())) continue;
    await capture(await badge.elementHandle());
  }
  const cards = page.getByTestId(TID.channelCard);
  for (let i = 0; i < (await cards.count()); i += 1) {
    const card = cards.nth(i);
    if (!(await card.isVisible())) continue;
    await capture(await card.elementHandle());
  }
  return captured;
}

/**
 * Whether a captured control is still on the page. Only a control that was inside a toast may leave
 * — the toast closes itself — so any other detachment is reported instead of skipped, or the check
 * could pass on nothing after the page re-rendered.
 */
async function stillThere(control: CapturedControl): Promise<boolean> {
  const attached = await control.handle.evaluate((el) => el.isConnected).catch(() => false);
  if (attached) return true;
  expect(
    control.inToast,
    `[oracle:owner-review] control "${control.name}" left the page while the check ran`,
  ).toBe(true);
  return false;
}

/** Hover without focusing or clicking must never create a tooltip or popover. */
export async function expectNoHoverOnlyLayers(page: Page, label: string): Promise<void> {
  for (const control of await capturedControls(page)) {
    if (!(await stillThere(control))) continue;
    await page.mouse.move(0, 0);
    const before =
      (await page.getByRole('tooltip').count()) +
      (await page.getByRole('dialog').count()) +
      (await page.getByTestId(TID.infoTipPopover).count()) +
      (await page.getByTestId(TID.statusRefusalPopover).count());
    await control.handle.hover();
    // The current tooltip delay is 350ms; observe beyond it, without focusing or clicking.
    await page.waitForTimeout(400);
    const after =
      (await page.getByRole('tooltip').count()) +
      (await page.getByRole('dialog').count()) +
      (await page.getByTestId(TID.infoTipPopover).count()) +
      (await page.getByTestId(TID.statusRefusalPopover).count());
    expect(after, `[oracle:expectNoHoverOnlyLayers] ${label}: hover on ${control.name}`).toBe(
      before,
    );
  }
}

/** Hover may change colour, but not geometry, animation, transition or shadow. */
export async function expectHoverColourOnly(page: Page, label: string): Promise<void> {
  for (const control of await capturedControls(page)) {
    if (!(await stillThere(control))) continue;
    const style = () =>
      control.handle.evaluate((el) => {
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
    await control.handle.hover();
    const after = await style();
    const prefix = `[oracle:expectHoverColourOnly] ${label}: ${control.name}`;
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

/**
 * Permit only the document and a single drawer body to scroll vertically. The body is the modal
 * panel's own last child (header, toast band, body — DR4): the panel itself and anything nested
 * inside the body may not scroll.
 */
export async function expectNoInnerScrollbars(page: Page, label: string): Promise<void> {
  const issues = await page.evaluate(() => {
    const result: string[] = [];
    const drawerScrollports = new Set<Element>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const el = node as HTMLElement;
      node = walker.nextNode();
      if (el === document.scrollingElement) continue;
      const css = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const dialog = el.parentElement;
      const isDrawerBody =
        dialog?.getAttribute('role') === 'dialog' &&
        dialog.getAttribute('aria-modal') === 'true' &&
        dialog.lastElementChild === el;
      if (
        isDrawerBody &&
        box.height > 0 &&
        ['auto', 'scroll'].includes(css.overflowY) &&
        el.scrollHeight > el.clientHeight
      ) {
        drawerScrollports.add(el);
        if (drawerScrollports.size > 1) result.push('drawer has more than one scrolling body');
        continue;
      }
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
  });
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
