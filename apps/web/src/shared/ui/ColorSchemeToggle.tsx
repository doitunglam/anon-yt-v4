import { ActionIcon, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { IconMoon, IconSun } from '@tabler/icons-react';
import { UI } from './test-ids';

/**
 * The app header's light/dark switch (`RULE-color-scheme`, docs/ui-guide.md §2 "Colour scheme
 * (light & dark)", REQ-channel-026.S7).
 *
 * Mantine owns the scheme, so this control only asks it to switch: it reads the *computed* scheme
 * (because `auto` can resolve to either one) and stores the owner's choice through the provider's
 * localStorage manager, so the pre-paint script in `index.html` restores it on the next load. The
 * accessible name is fixed (`UI.colorSchemeToggle`); the sun/moon icon shows the state, so the
 * control never renames itself and a test locates it by one stable name.
 */
export function ColorSchemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme('light');
  const dark = computedColorScheme === 'dark';

  return (
    <ActionIcon
      variant="default"
      size={44}
      onClick={() => setColorScheme(dark ? 'light' : 'dark')}
      aria-label={UI.colorSchemeToggle.name}
    >
      {dark ? <IconSun size={20} /> : <IconMoon size={20} />}
    </ActionIcon>
  );
}
