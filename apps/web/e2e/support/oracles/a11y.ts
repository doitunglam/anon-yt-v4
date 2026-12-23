import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID } from '../../../src/shared/ui/lib/test-ids.js';

/**
 * Accessibility quality oracles (`docs/testing-guide.md` §11): axe-core WCAG 2.2 AA audit and
 * sentence-case copy (`RULE-sentence-case`).
 */

const WCAG22AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * 9. Accessibility audit (`[UIC-E1..E6]` `[UIC-F3]`): `@axe-core/playwright` WCAG 2.2 AA check
 * with zero violations. Reports rule id, impact, target, HTML snippet, and failure summary.
 */
export async function expectAxeClean(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG22AA_TAGS).analyze();
  const formatted = results.violations.map((v) => {
    const firstNode = v.nodes[0];
    const html = firstNode ? firstNode.html.slice(0, 140) : '';
    const summary = firstNode?.failureSummary?.replace(/\s+/g, ' ').trim() ?? '';
    return `${v.id} (${v.impact ?? 'unknown'}, ${v.nodes.length} node(s)): ${v.help} | sample=${html} | ${summary}`;
  });
  expect(
    formatted,
    `[oracle:expectAxeClean] ${label}: ${formatted.length} accessibility violation(s):\n${formatted.join('\n')}`,
  ).toEqual([]);
}

/**
 * Interactive control name uniqueness & semantic list structure (`[UIC-E3]`):
 * - Inside `TID.proposedBadge`, pending change labels must render in a real list (`ul`, `ol`, or
 *   `role="list"`) with list items (`li` / `role="listitem"`), and every interactive button/link
 *   must have a distinct accessible name so different proposal threads are distinguishable.
 */
export async function expectUniqueInteractiveNames(page: Page, label: string): Promise<void> {
  const issues = await page.evaluate(
    ({ proposedBadgeId, proposedBadgeLabelId }) => {
      const problems: string[] = [];

      const isVisible = (el: Element): boolean => {
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const accessibleName = (el: Element): string => {
        const ariaLabel = el.getAttribute('aria-label')?.trim();
        if (ariaLabel) return ariaLabel;
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
          const text = labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
            .filter(Boolean)
            .join(' ');
          if (text) return text;
        }
        return ((el as HTMLElement).innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
      };

      const badges = [...document.querySelectorAll(`[data-testid="${proposedBadgeId}"]`)].filter(
        isVisible,
      );
      for (const badge of badges) {
        const labels = [...badge.querySelectorAll(`[data-testid="${proposedBadgeLabelId}"]`)].filter(
          isVisible,
        );
        for (const lbl of labels) {
          const listItem = lbl.closest('li, [role="listitem"]');
          const list = listItem?.closest('ul, ol, [role="list"]');
          if (!listItem || !list || !badge.contains(list)) {
            problems.push(
              `ProposedBadge label "${(lbl.textContent ?? '').trim()}" is not inside a real list (ul/ol/[role="list"] > li/[role="listitem"])`,
            );
          }
        }

        const controls = [
          ...badge.querySelectorAll('button, a[href], [role="button"], [role="link"]'),
        ].filter(isVisible);
        const seen = new Map<string, number>();
        for (const ctrl of controls) {
          const name = accessibleName(ctrl);
          seen.set(name, (seen.get(name) ?? 0) + 1);
        }
        for (const [name, count] of seen) {
          if (count > 1) {
            problems.push(
              `ProposedBadge renders ${count} controls with duplicate accessible name "${name}"`,
            );
          }
        }
      }

      return problems;
    },
    { proposedBadgeId: TID.proposedBadge, proposedBadgeLabelId: TID.proposedBadgeLabel },
  );

  expect(
    issues,
    `[oracle:expectUniqueInteractiveNames] ${label}: duplicate or unstructured control violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

/**
 * Single centralized allowlist of proper nouns and acronyms permitted in uppercase after the first
 * word of a UI heading, dialog title, or button (`[UIC-D5]`).
 */
export const SENTENCE_CASE_ALLOWLIST: ReadonlySet<string> = new Set([
  'AI',
  'API',
  'CAS',
  'CSS',
  'HTML',
  'HTTP',
  'ID',
  'JSON',
  'OK',
  'OS',
  'URL',
  'All-in-One',
  'Studio',
  // The five pipeline steps are proper nouns (`STEP_LABELS`), e.g. `Show 2 more in Assembly`
  'Topic',
  'Investigation',
  'Script',
  'Material',
  'Assembly',
]);

/**
 * Pure sentence-case checker: splits `text` into sentence/colon segments and returns every
 * non-initial word that starts with a capital letter (`A–Z` followed by a lowercase letter) and is
 * not in `SENTENCE_CASE_ALLOWLIST`.
 */
export function findSentenceCaseViolations(
  text: string,
  allowlist: ReadonlySet<string> = SENTENCE_CASE_ALLOWLIST,
): string[] {
  const offending: string[] = [];
  const segments = text
    .split(/(?::\s+|[.!?]\s+)/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const words = segment
      .split(/\s+/)
      .map((raw) => raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
      .filter(Boolean);
    for (let i = 1; i < words.length; i += 1) {
      const word = words[i]!;
      if (allowlist.has(word)) continue;
      if (/^[A-Z0-9]{2,}$/.test(word)) continue;
      if (/^[A-Z][a-z]/.test(word)) {
        offending.push(word);
      }
    }
  }
  return offending;
}

/**
 * 12. Sentence case (`[UIC-D5]`): every visible heading (`h1`–`h6` / `role="heading"`), dialog
 * title, and UI button (`button` / `role="button"`) uses sentence case (excluding user-entered
 * entity names passed via `ignoreTexts` and channel-card name triggers).
 */
export async function expectSentenceCase(
  page: Page,
  label: string,
  options: { ignoreTexts?: readonly string[] } = {},
): Promise<void> {
  const candidates = await page.evaluate(
    ({ channelCardId }) => {
      const results: Array<{ kind: string; text: string }> = [];
      const seen = new Set<Element>();

      const record = (el: HTMLElement, kind: string) => {
        if (seen.has(el)) return;
        seen.add(el);
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const text = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text.length === 0) return;
        results.push({ kind, text });
      };

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();

        if (/^H[1-6]$/.test(el.tagName) || el.getAttribute('role') === 'heading') {
          record(el, el.tagName.toLowerCase());
          continue;
        }
        if (el.getAttribute('role') === 'dialog') {
          const labelledBy = el.getAttribute('aria-labelledby');
          if (labelledBy) {
            for (const id of labelledBy.split(/\s+/)) {
              const titleEl = document.getElementById(id);
              if (titleEl) record(titleEl, 'dialog-title');
            }
          }
          continue;
        }
        if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') {
          // Skip channel-name card triggers (user-entered channel names, not UI chrome).
          const card = el.closest(`[data-testid="${channelCardId}"]`);
          if (card && !el.hasAttribute('data-testid')) continue;
          record(el, 'button');
        }
      }
      return results;
    },
    { channelCardId: TID.channelCard },
  );

  const ignoreSet = new Set((options.ignoreTexts ?? []).map((t) => t.trim()));
  const issues: string[] = [];
  for (const candidate of candidates) {
    if (ignoreSet.has(candidate.text)) continue;
    const badWords = findSentenceCaseViolations(candidate.text);
    if (badWords.length > 0) {
      issues.push(
        `${candidate.kind} "${candidate.text}" violates sentence case (unexpected capitalized word(s): ${badWords.join(', ')})`,
      );
    }
  }

  expect(
    issues,
    `[oracle:expectSentenceCase] ${label}: sentence-case violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}

export interface MinFontSizeOptions {
  /** Smallest allowed computed `font-size` in px (`docs/ui-guide.md` §12.1: `12.5`). */
  minPx?: number;
}

/**
 * 17. Type floor (`REQ-channel-036.S4`, ui-guide §12.1 "Nothing under 12.5px"): every visible
 * element that carries its own text (meta, legend, step counts, gate bands, `SegmentedControl`
 * labels, table headers, footer counts, badges) renders at a computed `font-size >= minPx`.
 * Visually-hidden text (screen-reader only) is skipped; form-control values are not text nodes.
 */
export async function expectMinFontSize(
  page: Page,
  label: string,
  options: MinFontSizeOptions = {},
): Promise<void> {
  const minPx = options.minPx ?? 12.5;

  const issues = await page.evaluate(
    ({ floor }) => {
      const problems: string[] = [];
      const seen = new Set<string>();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;

        let text = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) text += child.textContent ?? '';
        }
        text = text.trim();
        if (text.length === 0) continue;

        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const cs = window.getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath.includes('inset(50%)')) continue;
        let hiddenAncestor = false;
        for (let a: HTMLElement | null = el.parentElement; a; a = a.parentElement) {
          const acs = window.getComputedStyle(a);
          if (acs.display === 'none' || acs.visibility === 'hidden' || acs.opacity === '0') {
            hiddenAncestor = true;
            break;
          }
        }
        if (hiddenAncestor) continue;

        const size = Number.parseFloat(cs.fontSize);
        if (size + 0.01 < floor) {
          const key = `${text.slice(0, 40)}|${cs.fontSize}`;
          if (seen.has(key)) continue;
          seen.add(key);
          problems.push(`"${text.slice(0, 60)}" renders at ${cs.fontSize} (< ${floor}px)`);
        }
      }
      return problems;
    },
    { floor: minPx },
  );

  expect(
    issues,
    `[oracle:expectMinFontSize] ${label}: ${issues.length} text element(s) under the ${minPx}px type floor:\n${issues.join('\n')}`,
  ).toEqual([]);
}

export interface DocumentTitleAnd404Options {
  /**
   * Expected exact route `<title>` (owner decision 2026-12-03: `'Channels — All-in-One Studio'`,
   * `'<channel name> — All-in-One Studio'`, `'Jobs — All-in-One Studio'`,
   * `'<run label, else run id> — All-in-One Studio'`).
   */
  expectedTitle: string | RegExp;
  /** Collected console/page errors from `openContextPage`. */
  errors?: readonly string[];
}

/**
 * 21. Document title per route & zero 404 assets (`[UIC-F4]` `[UIC-D5]`):
 * - Verifies `document.title` matches the exact expected route title (including `"All-in-One Studio"`
 *   with em dash `—`, never `"All-in-One Jobs"`);
 * - Verifies zero 404 console errors and that the declared `<link rel="icon">` (or `/favicon.ico`
 *   fallback when none is declared) resolves with HTTP 200 and a non-HTML icon/image payload.
 */
export async function expectDocumentTitleAndNo404s(
  page: Page,
  label: string,
  options: DocumentTitleAnd404Options,
): Promise<void> {
  const { expectedTitle, errors = [] } = options;
  const issues: string[] = [];
  const title = await page.title();

  if (/All-in-One Jobs/i.test(title)) {
    issues.push(`stale document title "${title}" (contains "All-in-One Jobs")`);
  }
  if (!title.includes('All-in-One Studio')) {
    issues.push(`document title "${title}" must include "All-in-One Studio"`);
  }
  const matchesTitle =
    typeof expectedTitle === 'string' ? title === expectedTitle : expectedTitle.test(title);
  if (!matchesTitle) {
    issues.push(`document title "${title}" does not match expected ${String(expectedTitle)}`);
  }

  for (const err of errors) {
    if (/\b404\b|not found/i.test(err)) {
      issues.push(`console 404 error: ${err}`);
    }
  }

  const iconHref = await page.evaluate(() => {
    const link = document.querySelector('link[rel~="icon"]') as HTMLLinkElement | null;
    return link ? link.getAttribute('href') : null;
  });

  if (!iconHref || !iconHref.startsWith('data:image/')) {
    const targetPath = iconHref ?? '/favicon.ico';
    const res = await page.request.get(targetPath);
    const contentType = res.headers()['content-type'] ?? '';
    if (res.status() >= 400) {
      issues.push(`${targetPath} returned HTTP ${res.status()}`);
    } else if (contentType.includes('text/html')) {
      issues.push(`${targetPath} returned HTML fallback instead of an icon/image (${contentType})`);
    }
  }

  expect(
    issues,
    `[oracle:expectDocumentTitleAndNo404s] ${label}: route title / asset 404 violation(s):\n${issues.join('\n')}`,
  ).toEqual([]);
}
