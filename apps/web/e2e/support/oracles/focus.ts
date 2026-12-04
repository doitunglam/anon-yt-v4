import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * Focus quality oracle (`docs/testing-guide.md` §11): a full `Tab` / `Shift+Tab` walk where no
 * focused control sits under the fixed/sticky header or outside the viewport, no `:focus-visible`
 * ring is clipped by an ancestor with `overflow: hidden/clip`, and every focus stop (including
 * `[tabindex]` non-button stops) renders a design-token focus ring rather than `outline-style: auto`.
 */

/**
 * 10. Focus not obscured & focus-ring integrity (`[UIC-E2]`, WCAG 2.2 SC 2.4.11 & 2.4.7):
 * Walks every focusable control forward with `Tab` and then backward from the bottom with
 * `Shift+Tab` (either across the whole page, or inside the currently open `[role="dialog"]`),
 * including `[tabindex]` non-button focus stops.
 * - Every focused element outside the fixed/sticky header sits fully below header bottom and
 *   completely inside the viewport.
 * - No focused ring is clipped by an ancestor with `overflow: hidden` or `overflow: clip`.
 * - Every focused stop paints Mantine's design-token focus ring (never `outline-style: auto` or
 *   an unstyled/off-token focus state).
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
          return { done: true, issues: [] as string[] };
        }

        const dialog = dialogMode ? document.querySelector('[role="dialog"]') : null;
        if (dialogMode && dialog && !dialog.contains(active)) {
          return { done: true, issues: [] as string[] };
        }

        // Hidden radio/checkbox inputs (e.g. Mantine SegmentedControl) paint their focus ring on
        // their sibling/associated <label>; resolve that visual focus target when the input is 0x0.
        let visualTarget: HTMLElement = active;
        const activeRect = active.getBoundingClientRect();
        if (activeRect.width <= 1 || activeRect.height <= 1) {
          const input = active as HTMLInputElement;
          const labelFromInput =
            input.tagName === 'INPUT'
              ? ((input.labels?.[0] as HTMLElement | undefined) ??
                (input.nextElementSibling?.tagName === 'LABEL'
                  ? (input.nextElementSibling as HTMLElement)
                  : undefined))
              : undefined;
          if (!labelFromInput) {
            return { done: false, issues: [] as string[] };
          }
          const lr = labelFromInput.getBoundingClientRect();
          if (lr.width <= 0 || lr.height <= 0) {
            return { done: false, issues: [] as string[] };
          }
          visualTarget = labelFromInput;
        }

        const rect = visualTarget.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          return { done: false, issues: [] as string[] };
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

        const inHeader = Boolean(stickyHeader && stickyHeader.contains(visualTarget));
        const headerBottom = stickyHeader ? stickyHeader.getBoundingClientRect().bottom : 0;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const desc = (
          active.getAttribute('aria-label')?.trim() ||
          (visualTarget.innerText ?? visualTarget.textContent ?? '').trim() ||
          active.getAttribute('data-testid') ||
          active.tagName.toLowerCase()
        )
          .replace(/\s+/g, ' ')
          .slice(0, 50);

        const issues: string[] = [];
        if (!inHeader && headerBottom > 0 && rect.top < headerBottom - 1) {
          issues.push(
            `${dir}: focused "${desc}" top (${Math.round(rect.top)}px) is obscured by sticky header (bottom=${Math.round(headerBottom)}px)`,
          );
        } else if (rect.top < -1 || rect.bottom > vh + 1 || rect.left < -1 || rect.right > vw + 1) {
          issues.push(
            `${dir}: focused "${desc}" (${Math.round(rect.left)},${Math.round(rect.top)}..${Math.round(rect.right)},${Math.round(rect.bottom)}) is outside viewport (${vw}x${vh})`,
          );
        }

        // Resolve Mantine design-token ring colours in the active colour scheme.
        const probe = document.createElement('div');
        probe.style.outlineStyle = 'solid';
        probe.style.outlineColor = 'var(--mantine-primary-color-filled)';
        probe.style.borderColor = 'var(--mantine-color-error)';
        document.body.append(probe);
        const probeCs = window.getComputedStyle(probe);
        const primaryRingColor = probeCs.outlineColor;
        const errorRingColor = probeCs.borderColor;
        probe.remove();

        const cs = window.getComputedStyle(visualTarget);
        const outlineWidth = Number.parseFloat(cs.outlineWidth) || 0;
        const outlineOffset = Number.parseFloat(cs.outlineOffset) || 0;

        if (cs.outlineStyle === 'auto') {
          issues.push(
            `${dir}: focused "${desc}" (<${active.tagName.toLowerCase()}>) uses browser-default outline-style: auto instead of design-token focus ring`,
          );
        } else {
          const isFormField =
            (active.tagName === 'INPUT' &&
              !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(
                (active as HTMLInputElement).type,
              )) ||
            active.tagName === 'TEXTAREA' ||
            active.tagName === 'SELECT';

          const hasTokenOutline =
            cs.outlineStyle === 'solid' &&
            outlineWidth >= 1.5 &&
            (cs.outlineColor === primaryRingColor || cs.outlineColor === errorRingColor);

          if (isFormField) {
            if (cs.outlineStyle !== 'none' && !hasTokenOutline) {
              issues.push(
                `${dir}: focused input "${desc}" uses non-design-token focus outline (outline=${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor})`,
              );
            }
          } else if (!hasTokenOutline) {
            issues.push(
              `${dir}: focused "${desc}" (<${active.tagName.toLowerCase()}>) uses non-design-token focus ring (outline=${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}; expected >=1.5px solid ${primaryRingColor})`,
            );
          }
        }

        // Reject a focus ring clipped by an ancestor with overflow: hidden / clip.
        const ringOutset =
          cs.outlineStyle !== 'none' && outlineWidth > 0
            ? Math.max(0, outlineWidth + outlineOffset)
            : 0;
        if (ringOutset > 0) {
          let current: HTMLElement | null = visualTarget;
          while (current && current !== document.body && current !== document.documentElement) {
            const currentPos = window.getComputedStyle(current).position;
            const anc: HTMLElement | null = current.parentElement;
            if (!anc || anc === document.body || anc === document.documentElement) break;
            const acs = window.getComputedStyle(anc);
            // A `position: fixed` element is only clipped by ancestors that establish a containing block.
            if (
              currentPos === 'fixed' &&
              acs.transform === 'none' &&
              acs.filter === 'none' &&
              acs.perspective === 'none' &&
              !acs.contain.includes('layout') &&
              !acs.contain.includes('paint')
            ) {
              current = anc;
              continue;
            }
            const clipX = acs.overflowX === 'hidden' || acs.overflowX === 'clip';
            const clipY = acs.overflowY === 'hidden' || acs.overflowY === 'clip';
            if (clipX || clipY) {
              const aRect = anc.getBoundingClientRect();
              const clipLeft = aRect.left + (Number.parseFloat(acs.borderLeftWidth) || 0);
              const clipRight = aRect.right - (Number.parseFloat(acs.borderRightWidth) || 0);
              const clipTop = aRect.top + (Number.parseFloat(acs.borderTopWidth) || 0);
              const clipBottom = aRect.bottom - (Number.parseFloat(acs.borderBottomWidth) || 0);
              const ancName =
                anc.getAttribute('data-testid') ||
                anc.getAttribute('role') ||
                anc.tagName.toLowerCase();

              if (
                clipX &&
                (rect.left - ringOutset < clipLeft - 0.5 ||
                  rect.right + ringOutset > clipRight + 0.5)
              ) {
                issues.push(
                  `${dir}: focused "${desc}" focus ring is clipped horizontally by ancestor "${ancName}" (overflow-x: ${acs.overflowX})`,
                );
                break;
              }
              if (
                clipY &&
                (rect.top - ringOutset < clipTop - 0.5 ||
                  rect.bottom + ringOutset > clipBottom + 0.5)
              ) {
                issues.push(
                  `${dir}: focused "${desc}" focus ring is clipped vertically by ancestor "${ancName}" (overflow-y: ${acs.overflowY})`,
                );
                break;
              }
            }
            current = anc;
          }
        }

        const wrappedBack = dir === 'Shift+Tab' && active === w.__focusWalkFirst;
        return { done: isFirstRepeat || wrappedBack, issues };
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
      for (const issue of result.issues) violations.add(issue);
      if (result.done) break;
    }

    // Ensure every visible `[tabindex]` non-button focus stop in scope was visited during Tab walk.
    const unvisitedTabStops = await page.evaluate((dialogMode) => {
      const w = window as unknown as { __focusWalkVisited?: HTMLElement[] };
      const visited = new Set(w.__focusWalkVisited ?? []);
      const scope = dialogMode ? document.querySelector('[role="dialog"]') : document.body;
      if (!scope) return [] as string[];
      const missing: string[] = [];
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
      let n = walker.nextNode();
      while (n) {
        const el = n as HTMLElement;
        n = walker.nextNode();
        if (!dialogMode && el.closest('[role="dialog"]')) continue;
        const tabAttr = el.getAttribute('tabindex');
        if (tabAttr === null) continue;
        const tabVal = Number.parseInt(tabAttr, 10);
        if (Number.isNaN(tabVal) || tabVal < 0) continue;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (!visited.has(el)) {
          const text = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim();
          missing.push(text.slice(0, 50));
        }
      }
      return missing;
    }, inDialog);
    for (const stop of unvisitedTabStops) {
      violations.add(`Tab walk missed [tabindex] focus stop "${stop}"`);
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
        for (const issue of result.issues) violations.add(issue);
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
    `[oracle:expectFocusNotObscured] ${label}: ${list.length} focus visibility/ring violation(s):\n${list.join('\n')}`,
  ).toEqual([]);
}
