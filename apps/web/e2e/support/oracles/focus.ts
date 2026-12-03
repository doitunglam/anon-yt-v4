import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * Focus quality oracle (`docs/testing-guide.md` §11): a full `Tab` / `Shift+Tab` walk where no
 * focused control sits under the fixed/sticky header or outside the viewport.
 */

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
