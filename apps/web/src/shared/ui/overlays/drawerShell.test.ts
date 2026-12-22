import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const drawerShellCss = readFileSync(
  resolve(process.cwd(), 'src/shared/ui/overlays/drawerShell.module.css'),
  'utf8',
);
const editorModalCss = readFileSync(
  resolve(process.cwd(), 'src/shared/ui/overlays/EditorModal/EditorModal.module.css'),
  'utf8',
);
const infoTipCss = readFileSync(
  resolve(process.cwd(), 'src/shared/ui/primitives/InfoTip/InfoTip.module.css'),
  'utf8',
);

/**
 * Extracts every selector targeting `.className` (excluding descendant selectors like `.content .foo`)
 * from a CSS module and returns the number of `.className` class tokens in each selector.
 */
function selfClassSpecificity(css: string, className: string): Array<{ selector: string; count: number }> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const results: Array<{ selector: string; count: number }> = [];
  const ruleRe = /([^{}@]+)\{/g;
  let match: RegExpExecArray | null;
  while ((match = ruleRe.exec(stripped)) !== null) {
    const rawPrelude = match[1]!.trim();
    if (!rawPrelude || rawPrelude.startsWith('@')) continue;
    for (const part of rawPrelude.split(',')) {
      const selector = part.trim();
      // Ignore descendant/child rules targeting inner elements (e.g. `.body > form` or `.content .mantine-Notifications-root`).
      if (/[\s>+~]/.test(selector)) continue;
      const re = new RegExp(`\\.${className}(?![A-Za-z0-9_-])`, 'g');
      const count = (selector.match(re) ?? []).length;
      if (count > 0) {
        results.push({ selector, count });
      }
    }
  }
  return results;
}

describe('drawerShell CSS order independence', () => {
  it('[DR2] [DR4] drawerShell .content and .body outrank Mantine single-class drawer rules regardless of stylesheet order', () => {
    // `theme.ts` imports `InfoTip`, which imports `drawerShell.module.css`; production builds can
    // emit `drawerShell.module.css` before `@mantine/core/styles.css`. Every `.content` and `.body`
    // rule must have at least two class selectors (`.content.content`, `.body.body`) so Mantine's
    // single-class `.m_*` rules never win at equal specificity.
    const contentRules = selfClassSpecificity(drawerShellCss, 'content');
    const bodyRules = selfClassSpecificity(drawerShellCss, 'body');

    expect(contentRules.length).toBeGreaterThanOrEqual(2);
    expect(bodyRules.length).toBeGreaterThanOrEqual(2);

    for (const rule of [...contentRules, ...bodyRules]) {
      expect(
        rule.count,
        `drawerShell selector "${rule.selector}" must repeat its class at least twice to beat Mantine regardless of CSS order`,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('[DR2] [DR4] EditorModal .content and .body overrides outrank drawerShell regardless of stylesheet order', () => {
    const shellContentMax = Math.max(
      ...selfClassSpecificity(drawerShellCss, 'content').map((r) => r.count),
    );
    const shellBodyMax = Math.max(
      ...selfClassSpecificity(drawerShellCss, 'body').map((r) => r.count),
    );

    const modalContentRules = selfClassSpecificity(editorModalCss, 'content');
    const modalBodyRules = selfClassSpecificity(editorModalCss, 'body');

    expect(modalContentRules.length).toBeGreaterThanOrEqual(2);
    expect(modalBodyRules.length).toBeGreaterThanOrEqual(1);

    for (const rule of modalContentRules) {
      expect(
        rule.count,
        `EditorModal selector "${rule.selector}" must strictly outrank drawerShell (.content x${shellContentMax})`,
      ).toBeGreaterThan(shellContentMax);
    }
    for (const rule of modalBodyRules) {
      expect(
        rule.count,
        `EditorModal selector "${rule.selector}" must strictly outrank drawerShell (.body x${shellBodyMax})`,
      ).toBeGreaterThan(shellBodyMax);
    }
  });

  it('[DR4] InfoTip .root outranks Mantine ActionIcon single-class rules regardless of stylesheet order', () => {
    const rootRules = selfClassSpecificity(infoTipCss, 'root');
    expect(rootRules.length).toBeGreaterThanOrEqual(3);
    for (const rule of rootRules) {
      expect(
        rule.count,
        `InfoTip selector "${rule.selector}" must repeat .root at least twice`,
      ).toBeGreaterThanOrEqual(2);
    }
  });
});
