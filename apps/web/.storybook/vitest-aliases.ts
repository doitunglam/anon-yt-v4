/**
 * The Vitest entry points Storybook's own build swaps for browser-safe stand-ins. Each match is
 * exact: a prefix alias on `vitest` turns `vitest/browser` into a path inside the shim file.
 */
export function vitestAliases(here: string): Array<{ find: RegExp; replacement: string }> {
  return [
    { find: /^vitest$/, replacement: `${here}/vitest-shim.ts` },
    { find: /^vitest\/browser$/, replacement: `${here}/vitest-browser-shim.ts` },
  ];
}
