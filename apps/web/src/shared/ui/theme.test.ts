import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  getContrastColor,
  getPrimaryShade,
  luminance,
  mergeMantineTheme,
} from '@mantine/core';
import { theme } from './theme';

/** WCAG 2.2 AA contrast ratio between two `#rrggbb` hex colours. */
function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((left, right) => right - left);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** Extracts the palette shade index from `var(--mantine-color-<role>-<shade>)`. */
function parseHoverShade(cssVar: string, role: string): number | null {
  const match = new RegExp(`^var\\(--mantine-color-${role}-(\\d)\\)$`).exec(cssVar.trim());
  return match ? Number.parseInt(match[1]!, 10) : null;
}

describe('theme filled button tokens (primary blue & danger red)', () => {
  const merged = mergeMantineTheme(DEFAULT_THEME, theme);

  it.each([
    { role: 'blue' as const, scheme: 'light' as const },
    { role: 'blue' as const, scheme: 'dark' as const },
    { role: 'red' as const, scheme: 'light' as const },
    { role: 'red' as const, scheme: 'dark' as const },
  ])(
    'keeps $role filled background AA (>= 4.5:1) with white foreground and darkens on hover (shade + 1) in $scheme',
    ({ role, scheme }) => {
      const shade = getPrimaryShade(merged, scheme);
      const baseHex = merged.colors[role][shade];

      // Filled background must pair with white foreground at WCAG AA (>= 4.5:1); dark-mode
      // readable red text must come from a non-filled token, never by lightening the filled shade.
      const resolved = merged.variantColorResolver({
        color: role,
        variant: 'filled',
        theme: merged,
      });
      expect(resolved.color).toBe('var(--mantine-color-white)');
      expect(
        getContrastColor({ color: `${role}.${shade}`, theme: merged, autoContrast: true }),
      ).toBe('var(--mantine-color-white)');
      expect(contrastRatio(merged.white, baseHex)).toBeGreaterThanOrEqual(4.5);

      // Hover must step darker (shade + 1, clamped to 9), not lighter (shade - 1).
      const expectedHoverShade = Math.min(shade + 1, 9);
      const actualHoverShade = parseHoverShade(resolved.hover, role);
      expect(actualHoverShade).toBe(expectedHoverShade);

      const hoverHex = merged.colors[role][expectedHoverShade]!;
      expect(luminance(hoverHex)).toBeLessThan(luminance(baseHex));
      expect(contrastRatio(merged.white, hoverHex)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
