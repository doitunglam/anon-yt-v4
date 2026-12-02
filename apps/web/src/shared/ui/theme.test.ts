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

/** Normalizes a Mantine CSS length (`px` or `rem`) to pixels assuming a 16px root font size. */
function toPx(length: string | undefined): number | null {
  if (!length) return null;
  const trimmed = length.trim();
  const pxMatch = /^(\d+(?:\.\d+)?)px$/.exec(trimmed);
  if (pxMatch) return Number.parseFloat(pxMatch[1]!);
  const remMatch = /^(\d+(?:\.\d+)?)rem$/.exec(trimmed);
  if (remMatch) return Math.round(Number.parseFloat(remMatch[1]!) * 16 * 100) / 100;
  return null;
}

describe('theme filled button tokens (primary cobalt & danger red)', () => {
  const merged = mergeMantineTheme(DEFAULT_THEME, theme);

  it('[REQ-channel-036.S3] configures Studio desk primaryColor cobalt, self-hosted fonts, soft radii, and shadowless cards', () => {
    expect(merged.primaryColor).toBe('cobalt');
    expect(merged.colors['cobalt']).toHaveLength(10);

    expect(merged.headings.fontFamily).toMatch(/Bricolage Grotesque/i);
    expect(merged.fontFamily).toMatch(/Instrument Sans/i);
    expect(merged.fontFamilyMonospace).toMatch(/JetBrains Mono/i);

    const radiusPx = Object.values(merged.radius)
      .map((value) => toPx(value))
      .filter((value): value is number => value !== null);
    for (const expectedPx of [6, 10, 14, 18]) {
      expect(radiusPx).toContain(expectedPx);
    }

    const cardDefaults = merged.components?.Card?.defaultProps as { shadow?: string } | undefined;
    expect(cardDefaults?.shadow === undefined || cardDefaults.shadow === 'none').toBe(true);
  });

  it.each([
    { role: 'cobalt' as const, scheme: 'light' as const },
    { role: 'cobalt' as const, scheme: 'dark' as const },
    { role: 'red' as const, scheme: 'light' as const },
    { role: 'red' as const, scheme: 'dark' as const },
  ])(
    '[REQ-channel-036.S3] keeps $role filled background AA (>= 4.5:1) with white foreground and darkens on hover (shade + 1) in $scheme',
    ({ role, scheme }) => {
      const palette = merged.colors[role];
      expect(palette).toBeDefined();
      expect(palette).toHaveLength(10);

      const shade = getPrimaryShade(merged, scheme);
      const baseHex = palette![shade]!;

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

      const hoverHex = palette![expectedHoverShade]!;
      expect(luminance(hoverHex)).toBeLessThan(luminance(baseHex));
      expect(contrastRatio(merged.white, hoverHex)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
