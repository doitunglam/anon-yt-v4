import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/**
 * Token-form quality oracle (`docs/testing-guide.md` §11): distinct semantic token forms for
 * status, category, actor, gate, and multi-form legends (`RULE-token-forms`).
 */

export interface TokenFormsOracleOptions {
  /** Require detail-page tokens (`ActorChip`, review `Switch`, `Production plan` legend) to be present. */
  expectDetailTokens?: boolean;
  /** True when running under `prefers-reduced-motion: reduce` (Producing dot must not pulse). */
  reducedMotion?: boolean;
}

/**
 * 14. Distinct token forms (`[UIC-H3]`, `REQ-channel-036.S1`, `RULE-token-forms`):
 * - `EntityStatusBadge`: dot + visible word (only status uses a coloured dot; `Producing` pulses
 *   unless `reducedMotion: true`);
 * - `CategoryText`: Tabler `<svg>` + dimmed text, transparent background, zero border (never a pill);
 * - Actor markers: accessible robot/user icons without visible text;
 * - Pipeline steps: exactly one review `Switch` (`Pause after <Step> for review`) + legend;
 * - Slop guards: zero resting card drop shadows and never `>= 3` inline icon buttons in an output row.
 */
export async function expectTokenForms(
  page: Page,
  label: string,
  options: TokenFormsOracleOptions = {},
): Promise<void> {
  const { expectDetailTokens = false, reducedMotion = false } = options;

  const issues = await page.evaluate(
    ({
      statusId,
      jobStatusId,
      proposalStatusId,
      proposalCardId,
      assistantMessageId,
      assistantFailedBannerId,
      assistantFailedErrorId,
      assistantStreamingId,
      toastItemId,
      categoryId,
      actorId,
      actorUserIconId,
      actorRobotIconId,
      outputId,
      channelCardId,
      sectionCardId,
      headerMetaId,
      requireDetail,
      isReducedMotion,
    }) => {
      const problems: string[] = [];

      const RAW_LOWERCASE_ENUM =
        /^(queued|running|completed|failed|cancelled|held|applied|undone|refused|skipped|discarded|open|partially_applied|stale|planned|scripting|waiting|producing|done|awaiting_approval|none|drafting|proposed|approved|channel|series|move|episode|quick-write|workflow|propose|yolo)$/;
      const DOTTED_CODE_IDENTIFIER = /\b[a-z]+\.[a-z][A-Za-z]+\b/;

      const isVisible = (el: Element): boolean => {
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const findDotInStatusPill = (pill: Element): HTMLElement | null => {
        const pillBg = window.getComputedStyle(pill).backgroundColor;
        const walker = document.createTreeWalker(pill, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const el = node as HTMLElement;
          node = walker.nextNode();
          if (el.getAttribute('aria-hidden') !== 'true') continue;
          const rect = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          const radius = Number.parseFloat(cs.borderTopLeftRadius);
          const isCircle =
            rect.width >= 6 &&
            rect.height >= 6 &&
            Math.abs(rect.width - rect.height) <= 2 &&
            (cs.borderTopLeftRadius.includes('%') || radius >= rect.width / 2 - 1);
          const hasDistinctColor =
            cs.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            cs.backgroundColor !== 'transparent' &&
            cs.backgroundColor !== pillBg;
          if (isCircle && hasDistinctColor) return el;
        }
        return null;
      };

      // 1. Every status pill (entity, job, proposal card, and proposal action row) must use dot + word form.
      const statusPillSet = new Set<Element>();
      for (const selector of [
        `[data-testid="${statusId}"]`,
        `[data-testid="${jobStatusId}"]`,
        `[data-testid="${proposalStatusId}"]`,
        `[data-testid="${proposalCardId}"] [data-status]`,
        `[data-testid="${proposalCardId}"] .mantine-Badge-root`,
      ]) {
        for (const el of document.querySelectorAll(selector)) {
          if (isVisible(el)) statusPillSet.add(el);
        }
      }
      for (const pill of statusPillSet) {
        const status = pill.getAttribute('data-status') ?? 'unknown';
        const text = (pill.textContent ?? '').trim();
        if (text.length === 0) {
          problems.push(`StatusPill (${status}) has empty text`);
        } else if (RAW_LOWERCASE_ENUM.test(text)) {
          problems.push(
            `StatusPill "${text}" (${status}) renders raw lowercase enum copy (must be sentence case)`,
          );
        }
        const dot = findDotInStatusPill(pill);
        if (!dot) {
          problems.push(
            `StatusPill "${text}" (${status}) does not render a circular coloured status dot (>= 6px)`,
          );
          continue;
        }
        if (status === 'producing' || status === 'running') {
          const anim = window.getComputedStyle(dot).animationName;
          if (isReducedMotion && anim !== 'none') {
            problems.push(
              `Live status "${text}" (${status}) dot animates ("${anim}") despite prefers-reduced-motion: reduce`,
            );
          } else if (!isReducedMotion && anim === 'none') {
            problems.push(
              `Live status "${text}" (${status}) dot does not pulse (animation-name is "none")`,
            );
          }
        }
      }

      // 2. CategoryText must exist when cards or profile header exist, and have no fill or border.
      const hasCardsOrHeader =
        document.querySelectorAll(
          `[data-testid="${channelCardId}"], [data-testid="${headerMetaId}"]`,
        ).length > 0;
      const categories = [...document.querySelectorAll(`[data-testid="${categoryId}"]`)].filter(
        isVisible,
      );
      if (hasCardsOrHeader && categories.length === 0) {
        problems.push(
          `expected at least one visible CategoryText ([data-testid="${categoryId}"]) for niche/meta`,
        );
      }
      for (const cat of categories) {
        const text = (cat.textContent ?? '').trim();
        if (RAW_LOWERCASE_ENUM.test(text)) {
          problems.push(
            `CategoryText "${text}" renders raw lowercase enum copy (must be sentence case)`,
          );
        }
        const cs = window.getComputedStyle(cat);
        if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
          problems.push(
            `CategoryText "${text}" has non-transparent background "${cs.backgroundColor}" (must not be a pill)`,
          );
        }
        const borderWidths = [
          cs.borderTopWidth,
          cs.borderRightWidth,
          cs.borderBottomWidth,
          cs.borderLeftWidth,
        ];
        if (borderWidths.some((w) => Number.parseFloat(w) > 0)) {
          problems.push(
            `CategoryText "${text}" has visible border (${borderWidths.join('/')}) — must not be a pill`,
          );
        }
        let hasSvg = false;
        const walker = document.createTreeWalker(cat, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          if ((n as Element).tagName.toLowerCase() === 'svg') {
            hasSvg = true;
            break;
          }
          n = walker.nextNode();
        }
        if (!hasSvg) {
          problems.push(`CategoryText "${text}" is missing its Tabler icon`);
        }
      }

      // 3. ActorChips must render round avatar chips with distinct You vs Agent styling.
      const outputRows = [...document.querySelectorAll(`[data-testid="${outputId}"]`)].filter(
        isVisible,
      );
      const actorChips = [...document.querySelectorAll(`[data-testid="${actorId}"]`)].filter(
        isVisible,
      );
      if ((requireDetail || outputRows.length > 0) && actorChips.length === 0) {
        problems.push(
          `expected visible ActorChip ([data-testid="${actorId}"]) elements on detail page`,
        );
      }

      for (const chip of actorChips) {
        const actor = chip.getAttribute('data-actor');
        const text = (chip as HTMLElement).innerText.trim();
        if (actor !== 'you' && actor !== 'agent') {
          problems.push(`Actor marker has invalid data-actor="${String(actor)}"`);
          continue;
        }
        const expectedName = actor === 'you' ? 'You' : 'Agent';
        if (text !== '')
          problems.push(`Actor marker "${expectedName}" shows visible text: ${text}`);
        if (chip.getAttribute('aria-label') !== expectedName) {
          problems.push(`Actor marker is missing accessible name "${expectedName}"`);
        }
        const expectedIcon = actor === 'you' ? actorUserIconId : actorRobotIconId;
        if (!chip.querySelector(`[data-testid="${expectedIcon}"]`)) {
          problems.push(`Actor marker "${expectedName}" is missing its icon`);
        }
      }

      // 4. One review control per step (`D13`, `REQ-channel-030 N6`) and the Production plan legend.
      const stepItems = [...document.querySelectorAll('[data-testid^="step-timeline-"]')].filter(
        isVisible,
      );
      if (stepItems.length > 0) {
        for (const stepEl of stepItems) {
          const switches = [...stepEl.querySelectorAll('input[role="switch"]')].filter((input) =>
            isVisible(input.closest('label') ?? input),
          );
          // The accessible name may reach the input from its own `aria-label` or from the wrapping
          // `<label>` (`Pause for review`), so both count as the one review control.
          const reviewSwitches = switches.filter((input) => {
            const own = input.getAttribute('aria-label') ?? '';
            const label = input.closest('label')?.textContent ?? '';
            return /Pause after .+ for review/.test(own) || /Pause for review/.test(label);
          });
          if (switches.length !== 1 || reviewSwitches.length !== 1) {
            problems.push(
              `${stepEl.getAttribute('data-testid')}: ${switches.length} switches / ${reviewSwitches.length} review switches (must be exactly 1 of each)`,
            );
          }
          const legacyRadios = [...stepEl.querySelectorAll('input[type="radio"]')].filter((input) =>
            isVisible(input.closest('label') ?? input),
          );
          if (legacyRadios.length > 0) {
            problems.push(
              `${stepEl.getAttribute('data-testid')}: ${legacyRadios.length} legacy gate radios (must be 0)`,
            );
          }
          const stepText = stepEl.textContent ?? '';
          // The D13 gate band copy is gone; `D18`'s own gate label is the step's one review control.
          if (/Continues to .* automatically/.test(stepText)) {
            problems.push(
              `${stepEl.getAttribute('data-testid')}: legacy gate band copy must not render`,
            );
          }
        }

        // Production plan section card must not carry a legend in page flow.
        const planCard = [...document.querySelectorAll(`[data-testid="${sectionCardId}"]`)].find(
          (card) => (card.textContent ?? '').includes('Production plan'),
        );
        if (planCard) {
          const cardText = planCard.textContent ?? '';
          const hasLegend =
            /who signs off/i.test(cardText) ||
            (/pipeline waits/i.test(cardText) && /You/.test(cardText) && /Agent/.test(cardText));
          if (hasLegend) {
            problems.push('Production plan legend must not appear in page flow');
          }
        }
      }

      // 5. Slop guards: zero resting card drop shadows, and the two row actions D12 allows (pencil
      //    and trash) beside the drag grip stay under the 3-icon row budget (`RULE-taste` N3).
      for (const card of document.querySelectorAll(
        `[data-testid="${channelCardId}"], [data-testid="${sectionCardId}"]`,
      )) {
        if (!isVisible(card)) continue;
        const shadow = window.getComputedStyle(card).boxShadow;
        if (shadow && shadow !== 'none') {
          problems.push(`resting card has decorative drop shadow: box-shadow="${shadow}"`);
        }
      }

      for (const row of outputRows) {
        // The drag grip sits apart at the row start and is not a row action (`RULE-row-actions`),
        // so the budget counts only the row's own inline action icons: pencil + trash (D12).
        let actionIconCount = 0;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          const el = n as HTMLElement;
          n = walker.nextNode();
          if (
            el.tagName !== 'BUTTON' ||
            !isVisible(el) ||
            el.getAttribute('data-testid') === actorId ||
            (el.getAttribute('aria-label') ?? '').startsWith('Reorder ')
          )
            continue;
          const text = (el.innerText ?? el.textContent ?? '').trim();
          if (text.length === 0) actionIconCount += 1;
        }
        if (actionIconCount >= 3) {
          problems.push(
            `output row "${(row.textContent ?? '').trim().slice(0, 40)}" renders ${actionIconCount} inline action icons (must be < 3)`,
          );
        }
      }

      // 6. Assistant transcript turns must be accessible and visually distinct; failed turn errors
      //    must not duplicate verbatim into an active toast.
      const messages = [...document.querySelectorAll(`[data-testid="${assistantMessageId}"]`)].filter(
        isVisible,
      );
      const ownerTurns = messages.filter((m) => m.getAttribute('data-role') === 'owner');
      const assistantTurns = messages.filter((m) => m.getAttribute('data-role') === 'assistant');
      for (const turn of messages) {
        const aria = (turn.getAttribute('aria-label') ?? '').trim();
        if (aria.length === 0) {
          problems.push(
            `assistant message (${turn.getAttribute('data-role') ?? 'unknown'}) is missing an accessible aria-label`,
          );
        }
      }
      if (ownerTurns.length > 0 && assistantTurns.length > 0) {
        const o = ownerTurns[0]!;
        const a = assistantTurns[0]!;
        const oAria = (o.getAttribute('aria-label') ?? '').trim();
        const aAria = (a.getAttribute('aria-label') ?? '').trim();
        if (oAria && aAria && oAria === aAria) {
          problems.push(`owner and assistant turns share the same aria-label "${oAria}"`);
        }
        const oCs = window.getComputedStyle(o);
        const aCs = window.getComputedStyle(a);
        const oRect = o.getBoundingClientRect();
        const aRect = a.getBoundingClientRect();
        const sameBg = oCs.backgroundColor === aCs.backgroundColor;
        const sameLeft = Math.abs(oRect.left - aRect.left) < 8;
        const sameRight = Math.abs(oRect.right - aRect.right) < 8;
        if (sameBg && sameLeft && sameRight) {
          problems.push(
            'owner and assistant transcript turns look identical (same surface and alignment)',
          );
        }
      }

      const failedBanner = document.querySelector(`[data-testid="${assistantFailedBannerId}"]`);
      if (failedBanner && isVisible(failedBanner)) {
        for (const el of failedBanner.querySelectorAll('*')) {
          if (!isVisible(el) || el.getAttribute('data-testid') === assistantFailedErrorId) continue;
          if (el.children.length > 0) continue;
          const labelText = (el.textContent ?? '').trim();
          if (RAW_LOWERCASE_ENUM.test(labelText)) {
            problems.push(
              `Assistant failed banner renders raw lowercase enum copy "${labelText}" (must be sentence case)`,
            );
          }
        }
      }

      const streamingBar = document.querySelector(`[data-testid="${assistantStreamingId}"]`);
      if (streamingBar && isVisible(streamingBar)) {
        for (const el of streamingBar.querySelectorAll('*')) {
          if (!isVisible(el) || el.closest('button')) continue;
          if (el.children.length > 0) continue;
          const labelText = (el.textContent ?? '').trim();
          if (RAW_LOWERCASE_ENUM.test(labelText)) {
            problems.push(
              `Assistant streaming bar renders raw lowercase enum copy "${labelText}" (must be sentence case)`,
            );
          }
        }
      }

      const failedErr = document.querySelector(`[data-testid="${assistantFailedErrorId}"]`);
      if (failedErr && isVisible(failedErr)) {
        const failedText = (failedErr.textContent ?? '').trim();
        if (failedText.length > 0) {
          const toasts = [...document.querySelectorAll(`[data-testid="${toastItemId}"]`)].filter(
            isVisible,
          );
          for (const toast of toasts) {
            if ((toast.textContent ?? '').includes(failedText)) {
              problems.push(
                `failed turn error "${failedText.slice(0, 50)}" is duplicated in both transcript banner and toast`,
              );
            }
          }
        }
      }

      // 7. App-wide copy guard: reject dotted code identifiers (e.g. `series.startPlan`) in visible text.
      const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let textNode: Node | null;
      while ((textNode = textWalker.nextNode())) {
        const parent = textNode.parentElement;
        if (!parent || !isVisible(parent)) continue;
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;
        const raw = (textNode.textContent ?? '').trim();
        if (!raw) continue;
        const withoutUrls = raw.replace(/https?:\/\/\S+/gi, '').replace(/mailto:\S+/gi, '');
        const match = DOTTED_CODE_IDENTIFIER.exec(withoutUrls);
        if (match) {
          problems.push(`Visible text renders dotted code identifier "${match[0]}"`);
        }
      }

      // 8. Assistant cards must never render a raw lowercase identifier inside a <code> / <Code> element.
      const RAW_LOWERCASE_IDENTIFIER = /^[a-z][a-zA-Z0-9_.-]*$/;
      for (const codeEl of document.querySelectorAll(`[data-testid="${proposalCardId}"] code`)) {
        if (!isVisible(codeEl)) continue;
        const codeText = (codeEl.textContent ?? '').trim();
        if (RAW_LOWERCASE_IDENTIFIER.test(codeText)) {
          problems.push(
            `ProposalCard renders raw identifier "${codeText}" inside a <code> element (must be a human label in plain text)`,
          );
        }
      }

      return problems;
    },
    {
      statusId: TID.entityStatusBadge,
      jobStatusId: TID.statusBadge,
      proposalStatusId: TID.proposalActionStatus,
      proposalCardId: TID.proposalCard,
      assistantMessageId: TID.assistantMessage,
      assistantFailedBannerId: TID.assistantFailedBanner,
      assistantFailedErrorId: TID.assistantFailedError,
      assistantStreamingId: TID.assistantStreaming,
      toastItemId: TID.toastItem,
      categoryId: TID.categoryText,
      actorId: TID.actorChip,
      actorUserIconId: TID.actorUserIcon,
      actorRobotIconId: TID.actorRobotIcon,
      outputId: TID.outputItem,
      channelCardId: TID.channelCard,
      sectionCardId: TID.sectionCard,
      headerMetaId: TID.channelHeaderMeta,
      requireDetail: expectDetailTokens,
      isReducedMotion: reducedMotion,
    },
  );

  expect(
    issues,
    `[oracle:expectTokenForms] ${label}: token-form violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
