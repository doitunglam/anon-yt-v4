import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/**
 * Toast clearance quality oracle (`docs/testing-guide.md` §11): in-dialog toasts never intersect
 * dialog controls, and a page-level toast never covers the fixed `AppShell.Header` or its controls.
 *
 * D16 (owner, 2026-12-09) moved the page region to the viewport's bottom-right from `sm` up: the
 * placement itself is asserted by `expectPageToastsBottomRight` below, and this oracle keeps only
 * the invariants that stay true at every width (a toast is never *inside* the header, and never
 * overlaps a header control).
 */

/**
 * 7. Toast clearance (`[UIC-C4]` `[UIC-A6]`):
 * - Inside an open `Modal` (`[role="dialog"]`), visible toasts (`TID.toastItem`) never intersect
 *   any visible interactive control inside the dialog AND maintain at least `minGapPx` (default
 *   `8px`) vertical gap from controls whose horizontal spans overlap the toast.
 * - Outside a dialog (page-level toast), visible toasts never sit *inside* the fixed
 *   `AppShell.Header` (`toast.top >= header.bottom - 1`, true both above and below it) and never
 *   intersect any header control (such as `Toggle colour scheme`). The corner a page toast takes is
 *   `expectPageToastsBottomRight`'s business (D16), so this oracle passes for a top-right toast too
 *   and never substitutes for the placement check.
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
    ({ toastTestId, proposalCardId, filterNames, requiredGap }) => {
      const visibleToasts = [...document.querySelectorAll(`[data-testid="${toastTestId}"]`)]
        .map((el) => ({
          text: ((el as HTMLElement).innerText ?? el.textContent ?? '').trim().slice(0, 40),
          rect: el.getBoundingClientRect(),
          inSlot: el.closest('[class*="slotRoot"]') !== null,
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

      const openPanel = document.querySelector('aside[aria-label="Assistant"]');
      const panelVisible =
        openPanel !== null &&
        (() => {
          const cs = window.getComputedStyle(openPanel);
          const r = openPanel.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        })();

      const activeHost = dialogVisible ? openDialog : panelVisible ? openPanel : null;

      if (activeHost) {
        const hostLabel = dialogVisible ? 'dialog' : 'assistant panel';
        const controls = collectControls(activeHost);
        const proposalCards = !dialogVisible
          ? ([...activeHost.querySelectorAll(`[data-testid="${proposalCardId}"]`)] as HTMLElement[])
          : [];
        const targets = [...controls, ...proposalCards];
        const nameSet = filterNames ? new Set(filterNames) : null;

        for (const ctrl of targets) {
          // A toast's own controls (its close button) are part of the toast, not host controls
          // it could cover: a dialog's or panel's ToastSlot renders inside its subtree.
          if (ctrl.closest(`[data-testid="${toastTestId}"]`) !== null) continue;
          const cs = window.getComputedStyle(ctrl);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const cRect = ctrl.getBoundingClientRect();
          if (cRect.width <= 0 || cRect.height <= 0) continue;

          const isCard = ctrl.getAttribute('data-testid') === proposalCardId;
          const ctrlName = isCard
            ? 'proposal card'
            : ctrl.getAttribute('aria-label')?.trim() ||
              ((ctrl as HTMLElement).innerText ?? ctrl.textContent ?? '').trim().slice(0, 40) ||
              ctrl.tagName.toLowerCase();

          if (nameSet && !nameSet.has(ctrlName)) continue;

          for (const toast of visibleToasts) {
            const t = toast.rect;
            const overlapsX = t.right > cRect.left + 1 && t.left < cRect.right - 1;
            const overlapsY = t.bottom > cRect.top + 1 && t.top < cRect.bottom - 1;
            if (overlapsX && overlapsY) {
              collisions.push(
                `toast "${toast.text}" (${Math.round(t.left)},${Math.round(t.top)}..${Math.round(t.right)},${Math.round(t.bottom)}) overlaps ${hostLabel} ${isCard ? 'region' : 'control'} "${ctrlName}" (${Math.round(cRect.left)},${Math.round(cRect.top)}..${Math.round(cRect.right)},${Math.round(cRect.bottom)})`,
              );
              continue;
            }
            if (!isCard && overlapsX && requiredGap > 0) {
              if (t.bottom <= cRect.top + 1) {
                const gap = cRect.top - t.bottom;
                if (gap < requiredGap - 0.5) {
                  collisions.push(
                    `toast "${toast.text}" has only ${Math.round(gap)}px gap above ${hostLabel} control "${ctrlName}" (must be >= ${requiredGap}px)`,
                  );
                }
              } else if (cRect.bottom <= t.top + 1) {
                const gap = t.top - cRect.bottom;
                if (gap < requiredGap - 0.5) {
                  collisions.push(
                    `toast "${toast.text}" has only ${Math.round(gap)}px gap below ${hostLabel} control "${ctrlName}" (must be >= ${requiredGap}px)`,
                  );
                }
              }
            }
          }
        }
        if (dialogVisible) return collisions;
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
        const floatingToasts = visibleToasts.filter((t) => !t.inSlot);
        const hRect = appHeader.getBoundingClientRect();
        for (const toast of floatingToasts) {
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

          for (const toast of floatingToasts) {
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
      proposalCardId: TID.proposalCard,
      filterNames: options.onlyControlNames ?? null,
      requiredGap: minGapPx,
    },
  );

  expect(
    issues,
    `[oracle:expectToastsClearOfDialog] ${label}: toast clearance violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

export interface PageToastStackGeometry {
  viewportHeight: number;
  region: { top: number; bottom: number; left: number; right: number } | null;
  regionOverflowY: string | null;
  regionScrollHeight: number;
  regionClientHeight: number;
  appHeaderBottom: number | null;
  navbarRight: number | null;
  newest: { top: number; bottom: number } | null;
  oldest: { top: number; bottom: number } | null;
}

/**
 * Reads a page toast stack's geometry for a caller that asserts its own bound (for example the tall
 * stack a page can hold at `Notifications`' `limit`). It returns boxes, not judgements, so the caller
 * owns the assertion: DOM exploration lives here, where the forbidden bare-tag queries are allowed,
 * and the spec file keeps its registered-identity locators only.
 */
export async function readPageToastStack(page: Page): Promise<PageToastStackGeometry> {
  return page.evaluate(
    ({ toastId, navbarId, headerTag }) => {
      const boxes = [...document.querySelectorAll(`[data-testid="${toastId}"]`)]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        })
        .filter((box) => box.width > 0 && box.height > 0);

      let el: HTMLElement | null = document.querySelector(`[data-testid="${toastId}"]`);
      let region: HTMLElement | null = null;
      while (el) {
        if (el.getAttribute('data-position')) {
          region = el;
          break;
        }
        el = el.parentElement;
      }
      const regionRect = region?.getBoundingClientRect();
      const regionStyle = region ? window.getComputedStyle(region) : null;

      const header = [...document.querySelectorAll(headerTag)].find((candidate) => {
        const cs = window.getComputedStyle(candidate);
        const r = candidate.getBoundingClientRect();
        return (cs.position === 'fixed' || cs.position === 'sticky') && r.width > 0;
      });
      const navbar = document.querySelector(`[data-testid="${navbarId}"]`);

      return {
        viewportHeight: window.innerHeight,
        region: regionRect
          ? {
              top: regionRect.top,
              bottom: regionRect.bottom,
              left: regionRect.left,
              right: regionRect.right,
            }
          : null,
        regionOverflowY: regionStyle?.overflowY ?? null,
        regionScrollHeight: region?.scrollHeight ?? 0,
        regionClientHeight: region?.clientHeight ?? 0,
        appHeaderBottom: header ? header.getBoundingClientRect().bottom : null,
        navbarRight: navbar ? navbar.getBoundingClientRect().right : null,
        newest: boxes.at(-1) ?? null,
        oldest: boxes[0] ?? null,
      };
    },
    { toastId: TID.toastItem, navbarId: TID.appNavbar, headerTag: 'header' },
  );
}

/** The theme spacing step the toast region keeps from the corner it is docked to. */
const TOAST_CORNER_SPACING = 'var(--mantine-spacing-md)';
/** The page gutter a phone toast keeps on each side and at the bottom. */
const TOAST_PHONE_SPACING = 'var(--mantine-spacing-sm)';
/** The viewport width at and above which `@mantine/notifications` keeps the `bottom-right` corner. */
const SM_MIN_WIDTH_PX = 768;

/**
 * 14. Page-toast placement (`[UIC-C4]`, owner decision `D16`, `docs/ui-guide.md` §4):
 *
 * - At and above `sm` (`768px`), the page toast **region** sits in the viewport's bottom-right:
 *   its right edge is the provider's own `--mantine-spacing-md` inset from the viewport's right
 *   (within `tolerancePx`, default `2px`), and its bottom edge is the same inset from the bottom.
 *   The region, not each item, is what D16 docks: older toasts in a stack grow upward from it.
 * - The region is clear of the `AppShell.Header` and the desktop `AppShell.Navbar` (it never
 *   overlaps either box) — the corner sits in the content area, not over the shell.
 * - Below `sm`, the region keeps today's phone behaviour: docked to the bottom, spanning the page
 *   gutters (`--mantine-spacing-sm` each side) rather than hugging the right corner.
 *
 * The inset is resolved from the provider's spacing token in the live scheme rather than restated,
 * so the oracle follows the provider instead of pinning `16px`.
 *
 * Two stacked toasts: the newest is nearest the corner. The region appends in DOM order and lays
 * its stack downward, so on a bottom-docked region the newest (last) toast is the lowest one.
 *
 * Items are measured only for stacking order: an entering toast is briefly translated by its
 * transition, so item geometry is not a stable placement signal (the region is never transformed).
 */
export async function expectPageToastsBottomRight(
  page: Page,
  label: string,
  options: { tolerancePx?: number } = {},
): Promise<void> {
  const tolerancePx = options.tolerancePx ?? 2;

  const issues = await page.evaluate(
    ({ toastTestId, navAppNavbarId, spacingToken, phoneSpacingToken, smMinWidth, tolerance }) => {
      const problems: string[] = [];

      const items = [...document.querySelectorAll(`[data-testid="${toastTestId}"]`)]
        .map((el) => ({
          text: ((el as HTMLElement).innerText ?? el.textContent ?? '').trim().slice(0, 40),
          rect: el.getBoundingClientRect(),
        }))
        .filter((t) => t.rect.width > 0 && t.rect.height > 0);
      if (items.length === 0) return problems;

      // Inside an open dialog the toasts belong to the modal's status band, not the page corner.
      const dialog = document.querySelector('[role="dialog"]');
      if (dialog) {
        const cs = window.getComputedStyle(dialog);
        const dr = dialog.getBoundingClientRect();
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && dr.width > 0 && dr.height > 0) {
          return problems;
        }
      }

      // The docked region: the nearest positioned ancestor of a toast that carries a corner.
      const regionEl = (() => {
        let el: HTMLElement | null = document.querySelector(`[data-testid="${toastTestId}"]`);
        while (el) {
          const position = el.getAttribute('data-position');
          if (position) return el;
          el = el.parentElement;
        }
        return null;
      })();
      if (!regionEl) {
        return ['no toast region carries a corner position (D16 needs one)'];
      }
      const region = regionEl.getBoundingClientRect();

      // The provider's own spacing, resolved in the live scheme, is the inset both axes measure.
      const resolveSpacing = (token: string): number => {
        const probe = document.createElement('div');
        probe.style.padding = token;
        document.body.append(probe);
        const value = Number.parseFloat(window.getComputedStyle(probe).paddingTop) || 16;
        probe.remove();
        return value;
      };
      const inset = resolveSpacing(spacingToken);
      const phoneInset = resolveSpacing(phoneSpacingToken);

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;

      if (vw >= smMinWidth) {
        const rightGap = vw - region.right;
        const bottomGap = vh - region.bottom;
        if (!near(rightGap, inset)) {
          problems.push(
            `page toast region right gap is ${Math.round(rightGap)}px, expected ${Math.round(inset)}px from the viewport's right at ${vw}px (D16 bottom-right)`,
          );
        }
        if (!near(bottomGap, inset)) {
          problems.push(
            `page toast region bottom gap is ${Math.round(bottomGap)}px, expected ${Math.round(inset)}px from the viewport's bottom at ${vw}px (D16 bottom-right)`,
          );
        }
        if (region.left < vw / 2) {
          problems.push(
            `page toast region starts at x=${Math.round(region.left)}px of ${vw}px, so it is not docked to the right`,
          );
        }
      } else {
        const leftGap = region.left;
        const rightGap = vw - region.right;
        const bottomGap = vh - region.bottom;
        if (!near(bottomGap, phoneInset)) {
          problems.push(
            `phone toast region bottom gap is ${Math.round(bottomGap)}px, expected ${Math.round(phoneInset)}px from the bottom at ${vw}px`,
          );
        }
        if (!near(leftGap, phoneInset) || !near(rightGap, phoneInset)) {
          problems.push(
            `phone toast region spans ${Math.round(leftGap)}px..${Math.round(rightGap)}px gutter, expected ${Math.round(phoneInset)}px on both sides at ${vw}px`,
          );
        }
      }

      // The shell's own boxes are never covered by the region.
      const header = (() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as HTMLElement;
          node = walker.nextNode();
          if (el.tagName !== 'HEADER' || el.closest('[role="dialog"]')) continue;
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          if (
            (cs.position === 'fixed' || cs.position === 'sticky') &&
            r.width > 0 &&
            r.height > 0
          ) {
            return r;
          }
        }
        return null;
      })();

      const navbarEl = document.querySelector(`[data-testid="${navAppNavbarId}"]`);
      const navbar = (() => {
        if (!navbarEl) return null;
        const cs = window.getComputedStyle(navbarEl);
        if (cs.pointerEvents === 'none' || cs.visibility === 'hidden') return null;
        const r = navbarEl.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        // The mobile drawer is translated off-canvas when closed, so only a navbar pinned to an
        // edge counts as a real column.
        return near(r.left, 0) || near(r.right, vw) ? r : null;
      })();

      const overlaps = (a: DOMRect, b: DOMRect) =>
        a.right > b.left + 1 &&
        a.left < b.right - 1 &&
        a.bottom > b.top + 1 &&
        a.top < b.bottom - 1;

      if (header && overlaps(region, header)) {
        problems.push(
          `page toast region (${Math.round(region.left)},${Math.round(region.top)}..${Math.round(region.right)},${Math.round(region.bottom)}) overlaps the AppShell header (${Math.round(header.left)},${Math.round(header.top)}..${Math.round(header.right)},${Math.round(header.bottom)})`,
        );
      }
      if (navbar && overlaps(region, navbar)) {
        problems.push(
          `page toast region (${Math.round(region.left)},${Math.round(region.top)}..${Math.round(region.right)},${Math.round(region.bottom)}) overlaps the navbar column (${Math.round(navbar.left)},${Math.round(navbar.top)}..${Math.round(navbar.right)},${Math.round(navbar.bottom)})`,
        );
      }

      // Stack order: the newest toast is the nearest the docked corner (lowest on screen).
      if (items.length > 1) {
        for (let i = 1; i < items.length; i += 1) {
          const older = items[i - 1]!;
          const newer = items[i]!;
          if (!(newer.rect.bottom > older.rect.bottom)) {
            problems.push(
              `stacked toasts: newest "${newer.text}" bottom ${Math.round(newer.rect.bottom)}px is not below older "${older.text}" bottom ${Math.round(older.rect.bottom)}px, so the newest is not nearest the corner`,
            );
          }
        }
      }

      return problems;
    },
    {
      toastTestId: TID.toastItem,
      navAppNavbarId: TID.appNavbar,
      spacingToken: TOAST_CORNER_SPACING,
      phoneSpacingToken: TOAST_PHONE_SPACING,
      smMinWidth: SM_MIN_WIDTH_PX,
      tolerance: tolerancePx,
    },
  );

  expect(
    issues,
    `[oracle:expectPageToastsBottomRight] ${label}: page-toast placement violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
