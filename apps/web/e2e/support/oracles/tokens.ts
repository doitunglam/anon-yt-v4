import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/**
 * Token-form quality oracle (`docs/testing-guide.md` §11): distinct semantic token forms for
 * status, category, actor, gate, and multi-form legends (`RULE-token-forms`).
 */

export interface TokenFormsOracleOptions {
  /** Require detail-page tokens (`ActorChip`, `gateBand`, `Production plan` legend) to be present. */
  expectDetailTokens?: boolean;
  /** True when running under `prefers-reduced-motion: reduce` (Producing dot must not pulse). */
  reducedMotion?: boolean;
}

/**
 * 14. Distinct token forms (`[UIC-H3]`, `REQ-channel-036.S1`, `RULE-token-forms`):
 * - `EntityStatusBadge`: dot + visible word (only status uses a coloured dot; `Producing` pulses
 *   unless `reducedMotion: true`);
 * - `CategoryText`: Tabler `<svg>` + dimmed text, transparent background, zero border (never a pill);
 * - `ActorChip`: round avatar chip (`data-actor="you|agent"`), distinct `You` vs `Agent` avatars;
 * - Pipeline steps: `Pause for me` / `Keep going` `SegmentedControl` + `TID.gateBand` + legend;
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
      categoryId,
      actorId,
      gateBandId,
      outputId,
      channelCardId,
      sectionCardId,
      headerMetaId,
      requireDetail,
      isReducedMotion,
    }) => {
      const problems: string[] = [];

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

      // 1. Status pills must use dot + word form.
      const statusPills = [...document.querySelectorAll(`[data-testid="${statusId}"]`)].filter(
        isVisible,
      );
      for (const pill of statusPills) {
        const status = pill.getAttribute('data-status') ?? 'unknown';
        const text = (pill.textContent ?? '').trim();
        if (text.length === 0) {
          problems.push(`EntityStatusBadge (${status}) has empty text`);
        }
        const dot = findDotInStatusPill(pill);
        if (!dot) {
          problems.push(
            `EntityStatusBadge "${text}" (${status}) does not render a circular coloured status dot (>= 6px)`,
          );
          continue;
        }
        if (status === 'producing') {
          const anim = window.getComputedStyle(dot).animationName;
          if (isReducedMotion && anim !== 'none') {
            problems.push(
              `Producing status dot animates ("${anim}") despite prefers-reduced-motion: reduce`,
            );
          } else if (!isReducedMotion && anim === 'none') {
            problems.push('Producing status dot does not pulse (animation-name is "none")');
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

      let youAvatarStyle: string | null = null;
      let agentAvatarStyle: string | null = null;
      let youAvatarFill: string | null = null;
      let agentAvatarFill: string | null = null;

      for (const chip of actorChips) {
        const actor = chip.getAttribute('data-actor');
        const text = (chip.textContent ?? '').trim();
        if (actor !== 'you' && actor !== 'agent') {
          problems.push(`ActorChip "${text}" has invalid data-actor="${String(actor)}"`);
        }
        const chipCs = window.getComputedStyle(chip);
        if (Number.parseFloat(chipCs.borderTopLeftRadius) < 10) {
          problems.push(
            `ActorChip "${text}" border-radius (${chipCs.borderTopLeftRadius}) is not a round chip`,
          );
        }
        // Inspect the avatar inside the chip.
        let avatarSig: string | null = null;
        let avatarFill: string | null = null;
        const walker = document.createTreeWalker(chip, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          const el = n as HTMLElement;
          n = walker.nextNode();
          const cls = el.getAttribute('class') ?? '';
          const r = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          const isRoundAvatar =
            cls.includes('Avatar-root') ||
            (r.width >= 14 &&
              r.height >= 14 &&
              Math.abs(r.width - r.height) <= 2 &&
              (cs.borderTopLeftRadius.includes('%') ||
                Number.parseFloat(cs.borderTopLeftRadius) >= r.width / 2 - 1));
          if (isRoundAvatar) {
            // Mantine paints an Avatar's fill on an inner part (`placeholder`), not always on the
            // root: the fill is the first non-transparent background inside the avatar box.
            avatarFill = 'transparent';
            const fillWalker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
            let f: Node | null = el;
            while (f) {
              const bg = window.getComputedStyle(f as Element).backgroundColor;
              if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                avatarFill = bg;
                break;
              }
              f = fillWalker.nextNode();
            }
            avatarSig = `${avatarFill}|${cs.borderColor}|${cs.color}`;
            break;
          }
        }
        if (!avatarSig) {
          problems.push(`ActorChip "${text}" (${String(actor)}) is missing its round Avatar`);
        } else if (actor === 'you' && !youAvatarStyle) {
          youAvatarStyle = avatarSig;
          youAvatarFill = avatarFill;
        } else if (actor === 'agent' && !agentAvatarStyle) {
          agentAvatarStyle = avatarSig;
          agentAvatarFill = avatarFill;
        }
      }

      // `You` = filled ink avatar, `Agent` = outlined: in BOTH schemes the two must differ in fill
      // (round 3 review: in dark both rendered hollow and differed only by glyph/colour).
      const scheme = document.documentElement.getAttribute('data-mantine-color-scheme') ?? 'light';
      if (youAvatarFill !== null && youAvatarFill === 'transparent') {
        problems.push(`ActorChip "You" avatar has no fill in ${scheme} (must be filled ink)`);
      }
      if (youAvatarFill !== null && agentAvatarFill !== null && youAvatarFill === agentAvatarFill) {
        problems.push(
          `ActorChip "You" and "Agent" avatars share one fill (${youAvatarFill}) in ${scheme} (You filled, Agent outlined)`,
        );
      }

      if (youAvatarStyle && agentAvatarStyle && youAvatarStyle === agentAvatarStyle) {
        problems.push(
          `ActorChip "You" and "Agent" share identical avatar styling (${youAvatarStyle})`,
        );
      }

      // 4. Gate controls, gate bands, and Production plan legend.
      const stepItems = [...document.querySelectorAll('[data-testid^="step-timeline-"]')].filter(
        isVisible,
      );
      if (stepItems.length > 0) {
        const gateBands = [...document.querySelectorAll(`[data-testid="${gateBandId}"]`)].filter(
          isVisible,
        );
        if (gateBands.length < stepItems.length) {
          problems.push(
            `expected ${stepItems.length} visible gate bands ([data-testid="${gateBandId}"]), found ${gateBands.length}`,
          );
        }
        for (const band of gateBands) {
          const gate = band.getAttribute('data-gate');
          if (gate !== 'pause' && gate !== 'flow') {
            problems.push(`gateBand has invalid data-gate="${String(gate)}"`);
          }
        }
        for (const stepEl of stepItems) {
          const stepText = stepEl.textContent ?? '';
          if (!stepText.includes('Pause for me') || !stepText.includes('Keep going')) {
            problems.push(
              `${stepEl.getAttribute('data-testid')}: missing Pause for me / Keep going SegmentedControl`,
            );
          }
        }

        // Production plan section card must include a legend explaining actor chips and pause band.
        const planCard = [...document.querySelectorAll(`[data-testid="${sectionCardId}"]`)].find(
          (card) => (card.textContent ?? '').includes('Production plan'),
        );
        if (planCard) {
          const cardText = planCard.textContent ?? '';
          const hasLegend =
            /who signs off/i.test(cardText) ||
            (/pipeline waits/i.test(cardText) && /You/.test(cardText) && /Agent/.test(cardText));
          if (!hasLegend) {
            problems.push(
              'Production plan card is missing its one-line legend naming actor chips and pause gate band',
            );
          }
        }
      }

      // 5. Slop guards: zero resting card drop shadows, and < 3 inline icon-only buttons per output row.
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
        let iconBtnCount = 0;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT);
        let n = walker.nextNode();
        while (n) {
          const el = n as HTMLElement;
          n = walker.nextNode();
          if (el.tagName !== 'BUTTON' || !isVisible(el)) continue;
          const text = (el.innerText ?? el.textContent ?? '').trim();
          if (text.length === 0) iconBtnCount += 1;
        }
        if (iconBtnCount >= 3) {
          problems.push(
            `output row "${(row.textContent ?? '').trim().slice(0, 40)}" renders ${iconBtnCount} inline icon-only buttons (must be < 3)`,
          );
        }
      }

      return problems;
    },
    {
      statusId: TID.entityStatusBadge,
      categoryId: TID.categoryText,
      actorId: TID.actorChip,
      gateBandId: TID.gateBand,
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
