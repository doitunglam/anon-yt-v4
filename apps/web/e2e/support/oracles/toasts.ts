import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';
import { waitForLayerEntrance } from './layers.js';

/**
 * Toast clearance quality oracle (`docs/testing-guide.md` §11): in-dialog toasts never intersect
 * dialog controls, and a page-level toast never covers the fixed `AppShell.Header` or its controls.
 *
 * `RULE-toast-place` (owner, 2026-12-22) puts every toast in the viewport's top-left corner: the
 * placement itself is asserted by `expectToastsTopLeft` below, and this oracle keeps only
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
 *   intersect any header control (such as `Toggle colour scheme`). The corner a toast takes is
 *   `expectToastsTopLeft`'s business, so this oracle passes for a top-right toast too
 *   and never substitutes for the placement check.
 */
export async function expectToastsClearOfDialog(
  page: Page,
  label: string,
  options: { onlyControlNames?: readonly string[]; minGapPx?: number } = {},
): Promise<void> {
  await waitForLayerEntrance(page);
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
          element: el,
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

      // What the owner can see of an element: its box cut by the scrolling regions around it, so a
      // card scrolled away under the assistant's head is not "under" the toast shown there.
      const visibleBox = (el: Element) => {
        const box = el.getBoundingClientRect();
        let { top, right, bottom, left } = box;
        let node = el.parentElement;
        while (node && node !== document.body) {
          const { overflowY } = window.getComputedStyle(node);
          if (overflowY === 'auto' || overflowY === 'scroll') {
            const clip = node.getBoundingClientRect();
            top = Math.max(top, clip.top);
            right = Math.min(right, clip.right);
            bottom = Math.min(bottom, clip.bottom);
            left = Math.max(left, clip.left);
          }
          node = node.parentElement;
        }
        return { top, right, bottom, left, width: right - left, height: bottom - top };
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

      for (const toast of visibleToasts) {
        const rect = toast.rect;
        const textNodes = document.createTreeWalker(toast.element, NodeFilter.SHOW_TEXT);
        const targets: DOMRect[] = [];
        let textNode = textNodes.nextNode();
        while (textNode) {
          if (textNode.textContent?.trim()) {
            const range = document.createRange();
            range.selectNodeContents(textNode);
            targets.push(...range.getClientRects());
          }
          textNode = textNodes.nextNode();
        }
        const close = toast.element.querySelector('[aria-label="Dismiss notification"]');
        if (close) targets.push(close.getBoundingClientRect());
        for (const target of targets) {
          if (target.width <= 0 || target.height <= 0) continue;
          const x = (target.left + target.right) / 2;
          const y = (target.top + target.bottom) / 2;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !toast.element.contains(hit))
            collisions.push(
              `toast "${toast.text}" text or close button is covered at ${Math.round(x)},${Math.round(y)}`,
            );
        }
        if (dialogVisible) {
          const d = openDialog.getBoundingClientRect();
          const overlapsDrawer =
            rect.right > d.left &&
            rect.left < d.right &&
            rect.bottom > d.top &&
            rect.top < d.bottom;
          if (window.innerWidth >= 1024 && overlapsDrawer) {
            collisions.push(`drawer covers toast corner at ${window.innerWidth}px`);
          } else if (overlapsDrawer || window.innerWidth < 768) {
            const closeDrawer = openDialog.querySelector('[aria-label^="Close "]');
            if (closeDrawer && rect.top < closeDrawer.getBoundingClientRect().bottom - 1)
              collisions.push(`toast "${toast.text}" is not below the drawer header`);
          }
        }
      }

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
          const cRect = visibleBox(ctrl);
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
/** The gutter a phone toast keeps on each side and under the header. */
const TOAST_PHONE_SPACING = 'var(--mantine-spacing-sm)';
/** The viewport width at and above which toasts float in the corner. */
const SM_MIN_WIDTH_PX = 768;

/**
 * 14. Toast placement (`[UIC-C4]`, `RULE-toast-place`, `docs/ui-guide.md` §4):
 *
 * - At and above `sm` (`768px`) the toast **region** sits in the viewport's top-left corner, with
 *   or without a dialog or the assistant open: its left edge is the `--mantine-spacing-md` inset from
 *   the viewport's left (within `tolerancePx`) and its top edge the same inset under the
 *   `AppShell.Header`.
 * - Below `sm` a page toast is a band under the header spanning the page gutters. A toast raised in a
 *   full-screen dialog or the assistant takes a band in that layer instead, so placement there is
 *   `expectToastsClearOfDialog`'s business.
 * - Stacked toasts: the newest sits in the corner itself, and each older one follows
 *   `--mantine-spacing-md` below it.
 */
export async function expectToastsTopLeft(
  page: Page,
  label: string,
  options: { tolerancePx?: number } = {},
): Promise<void> {
  const tolerancePx = options.tolerancePx ?? 2;

  const issues = await page.evaluate(
    ({ toastTestId, spacingToken, phoneSpacingToken, smMinWidth, tolerance }) => {
      const problems: string[] = [];

      const items = [...document.querySelectorAll(`[data-testid="${toastTestId}"]`)]
        .map((el) => ({
          text: ((el as HTMLElement).innerText ?? el.textContent ?? '').trim().slice(0, 40),
          rect: el.getBoundingClientRect(),
        }))
        .filter((t) => t.rect.width > 0 && t.rect.height > 0);
      if (items.length === 0) return problems;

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
        return ['no toast region carries a corner position'];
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
      const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;

      // The corner hangs under the shell's fixed header.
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

      const headerBottom = header?.bottom ?? 0;
      const inSlot = regionEl.closest('[role="dialog"], aside[aria-label="Assistant"]') !== null;

      if (vw >= smMinWidth) {
        if (window.getComputedStyle(regionEl).position !== 'fixed') {
          problems.push(`toast region is not fixed to the viewport at ${vw}px (top-left corner)`);
        }
        if (!near(region.left, inset)) {
          problems.push(
            `toast region left gap is ${Math.round(region.left)}px, expected ${Math.round(inset)}px from the viewport's left at ${vw}px (top-left corner)`,
          );
        }
        if (!near(region.top - headerBottom, inset)) {
          problems.push(
            `toast region starts ${Math.round(region.top - headerBottom)}px under the header, expected ${Math.round(inset)}px at ${vw}px (top-left corner)`,
          );
        }
      } else if (!inSlot) {
        const rightGap = vw - region.right;
        if (!near(region.top - headerBottom, phoneInset)) {
          problems.push(
            `phone toast region starts ${Math.round(region.top - headerBottom)}px under the header, expected ${Math.round(phoneInset)}px at ${vw}px (top band)`,
          );
        }
        if (!near(region.left, phoneInset) || !near(rightGap, phoneInset)) {
          problems.push(
            `phone toast region spans ${Math.round(region.left)}px..${Math.round(rightGap)}px gutter, expected ${Math.round(phoneInset)}px on both sides at ${vw}px`,
          );
        }
      }

      // The newest toast touches the region's top edge: nothing is held above it.
      const top = items.at(-1)!;
      if (!near(top.rect.top, region.top)) {
        problems.push(
          `newest toast "${top.text}" starts ${Math.round(top.rect.top - region.top)}px below the region's corner`,
        );
      }

      // Stack order: the newest toast is the nearest the docked corner (highest on screen).
      if (items.length > 1) {
        for (let i = 1; i < items.length; i += 1) {
          const older = items[i - 1]!;
          const newer = items[i]!;
          if (!(newer.rect.top < older.rect.top)) {
            problems.push(
              `stacked toasts: newest "${newer.text}" top ${Math.round(newer.rect.top)}px is not above older "${older.text}" top ${Math.round(older.rect.top)}px, so the newest is not nearest the corner`,
            );
          }
          const gap = older.rect.top - newer.rect.bottom;
          if (!near(gap, inset)) {
            problems.push(
              `stacked toasts: "${newer.text}" and "${older.text}" are ${Math.round(gap)}px apart, expected ${Math.round(inset)}px`,
            );
          }
        }
      }

      return problems;
    },
    {
      toastTestId: TID.toastItem,
      spacingToken: TOAST_CORNER_SPACING,
      phoneSpacingToken: TOAST_PHONE_SPACING,
      smMinWidth: SM_MIN_WIDTH_PX,
      tolerance: tolerancePx,
    },
  );

  expect(
    issues,
    `[oracle:expectToastsTopLeft] ${label}: toast placement violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
