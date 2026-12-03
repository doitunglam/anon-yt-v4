import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/**
 * Toast clearance quality oracle (`docs/testing-guide.md` §11): in-dialog toasts never intersect
 * dialog controls, and page-level toasts sit below the fixed `AppShell.Header`.
 */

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
