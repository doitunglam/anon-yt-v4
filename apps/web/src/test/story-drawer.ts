import { expect, screen, waitFor } from 'storybook/test';
import { isMobileViewport } from '../visual/viewport';

/** A predefined `role + accessible name` identity from `test-ids.ts`. */
interface DrawerIdentity {
  role: string;
  name: string | RegExp;
}

/**
 * The drawer once its entrance has finished: fully opaque and no longer offset. Until then it is
 * still sliding in, so geometry and visibility do not yet read true.
 */
export async function findOpenDrawer({ role, name }: DrawerIdentity): Promise<HTMLElement> {
  const drawer = await screen.findByRole(role, { name });
  await waitFor(() => {
    const { opacity, transform } = getComputedStyle(drawer);
    expect(opacity).toBe('1');
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(transform);
  });
  return drawer;
}

/** A closing drawer stays in the page while it slides out: waits until it has left. */
export async function expectDrawerGone({ role, name }: DrawerIdentity): Promise<void> {
  await waitFor(() => expect(screen.queryByRole(role, { name })).toBeNull());
}

/**
 * `DR2`: below `sm` a bottom sheet across the full width, with the page visible above it and only
 * its top corners rounded; from `sm` up, docked to the right edge at full height.
 */
export function expectDrawerPlace(drawer: HTMLElement): void {
  const rect = drawer.getBoundingClientRect();
  const style = getComputedStyle(drawer);
  expect(Math.abs(rect.right - window.innerWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(rect.bottom - window.innerHeight)).toBeLessThanOrEqual(1);
  if (isMobileViewport()) {
    expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
    expect(rect.top).toBeGreaterThanOrEqual(8);
    expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThan(0);
    expect(parseFloat(style.borderBottomLeftRadius)).toBe(0);
  } else {
    expect(rect.width).toBeLessThan(window.innerWidth - 2);
    expect(rect.top).toBeLessThanOrEqual(1);
  }
}
