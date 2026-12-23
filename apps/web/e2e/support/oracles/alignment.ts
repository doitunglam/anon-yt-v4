import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/**
 * Alignment quality oracle (`docs/testing-guide.md` §11): bounding-box alignment of timeline
 * bullets, icon-label pairs, and shared output-row column grids (`RULE-align`).
 */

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
 *   for `grip`, `kindIcon`, `name`, `actorChip`, and `actions` (the row's first inline action, the
 *   pencil; D12 replaced the row `menu`) at `>= 768px`, even when kind text is omitted
 *   (`kindLabel === name`).
 */
export async function expectAlignment(
  page: Page,
  label: string,
  options: AlignmentOracleOptions = {},
): Promise<void> {
  const tolerancePx = options.tolerancePx ?? 1;

  const issues = await page.evaluate(
    ({
      tolerance,
      categoryId,
      actorId,
      outputId,
      outputNameId,
      proposalCardId,
      proposalRowId,
      proposalStatusId,
    }) => {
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
          type ColName = 'grip' | 'kindIcon' | 'name' | 'actor' | 'actions';
          const baselines: Partial<Record<ColName, { x: number; rowName: string }>> = {};

          for (const row of rows) {
            const nameEl = row.querySelector(`[data-testid="${outputNameId}"]`);
            const rowName = (nameEl?.textContent ?? '').trim() || 'unnamed output';

            const gripEl = row.querySelector('[aria-label^="Reorder "]');
            const kindIconEl = findFirstSvg(
              row,
              `[aria-label^="Reorder "], [aria-label^="Edit brief and checks of "], [data-testid="${actorId}"]`,
            );
            const actorEl = row.querySelector(`[data-testid="${actorId}"]`);
            // The row's last column holds its two inline actions (pencil then trash, D12); the
            // pencil's left edge is the column edge the retired row `⋯` menu used to define.
            const actionsEl = row.querySelector('[aria-label^="Edit brief and checks of "]');

            const cols: Array<[ColName, Element | null]> = [
              ['grip', gripEl],
              ['kindIcon', kindIconEl],
              ['name', nameEl],
              ['actor', actorEl],
              ['actions', actionsEl],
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

      // D. ProposalCard row alignment: action label text left-edge == status left-edge (±tolerancePx),
      //    and Undo button shares the status line's centre-y (±tolerancePx).
      const proposalCards = [...document.querySelectorAll(`[data-testid="${proposalCardId}"]`)].filter(
        isVisible,
      );
      for (const card of proposalCards) {
        const rows = [...card.querySelectorAll(`[data-testid="${proposalRowId}"]`)].filter(
          isVisible,
        );
        let baseLabelX: number | null = null;
        let baseStatusX: number | null = null;
        for (const row of rows) {
          const toggle = row.querySelector('[aria-expanded]');
          const status = row.querySelector(`[data-testid="${proposalStatusId}"]`);
          if (toggle && status && isVisible(toggle) && isVisible(status)) {
            const range = document.createRange();
            const textNode = [...toggle.childNodes].find(
              (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0,
            );
            const labelLeft = textNode
              ? (() => {
                  range.selectNodeContents(textNode);
                  return range.getBoundingClientRect().left;
                })()
              : toggle.getBoundingClientRect().left;
            const statusLeft = status.getBoundingClientRect().left;
            if (Math.abs(labelLeft - statusLeft) > tolerance) {
              problems.push(
                `proposal row "${(toggle.textContent ?? '').trim()}": label left (${labelLeft.toFixed(1)}px) does not align with status left (${statusLeft.toFixed(1)}px) (max ±${tolerance}px)`,
              );
            }
            if (baseLabelX === null) baseLabelX = labelLeft;
            else if (Math.abs(labelLeft - baseLabelX) > tolerance) {
              problems.push(
                `proposal row "${(toggle.textContent ?? '').trim()}": label left (${labelLeft.toFixed(1)}px) drifts from card baseline (${baseLabelX.toFixed(1)}px)`,
              );
            }
            if (baseStatusX === null) baseStatusX = statusLeft;
            else if (Math.abs(statusLeft - baseStatusX) > tolerance) {
              problems.push(
                `proposal row "${(toggle.textContent ?? '').trim()}": status left (${statusLeft.toFixed(1)}px) drifts from card baseline (${baseStatusX.toFixed(1)}px)`,
              );
            }

            let undoBtn: HTMLElement | null = null;
            const rowWalker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT);
            let rowNode = rowWalker.nextNode();
            while (rowNode) {
              const candidate = rowNode as HTMLElement;
              rowNode = rowWalker.nextNode();
              if (
                (candidate.tagName === 'BUTTON' || candidate.getAttribute('role') === 'button') &&
                (candidate.textContent ?? '').trim() === 'Undo' &&
                isVisible(candidate)
              ) {
                undoBtn = candidate;
                break;
              }
            }
            if (undoBtn) {
              const sRect = status.getBoundingClientRect();
              const uRect = undoBtn.getBoundingClientRect();
              const sCenter = sRect.top + sRect.height / 2;
              const uCenter = uRect.top + uRect.height / 2;
              if (Math.abs(sCenter - uCenter) > tolerance) {
                problems.push(
                  `proposal row "${(toggle.textContent ?? '').trim()}": Undo centre-y (${uCenter.toFixed(1)}px) differs from status centre-y (${sCenter.toFixed(1)}px) (max ±${tolerance}px)`,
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
      proposalCardId: TID.proposalCard,
      proposalRowId: TID.proposalActionRow,
      proposalStatusId: TID.proposalActionStatus,
    },
  );

  expect(
    issues,
    `[oracle:expectAlignment] ${label}: alignment violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
