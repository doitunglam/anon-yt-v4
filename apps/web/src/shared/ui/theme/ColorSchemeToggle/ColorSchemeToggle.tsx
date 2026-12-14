import { useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { MoonIcon, SunIcon } from '@phosphor-icons/react';
import { IconAction } from '../../primitives/IconAction';
import { UI } from '../../lib/test-ids';

/**
 * The app header's light/dark switch (`RULE-color-scheme`, docs/ui-guide.md §2 "Colour scheme
 * (light & dark)", REQ-channel-026.S7, REQ-channel-027.S3).
 *
 * Mantine owns the scheme, so this control only asks it to switch: it reads the *computed* scheme
 * (because `auto` can resolve to either one) and stores the owner's choice through the provider's
 * localStorage manager, so the pre-paint script in `index.html` restores it on the next load. The
 * accessible name is fixed (`UI.colorSchemeToggle`); the sun/moon icon shows the state, so the
 * control never renames itself and a test locates it by one stable name. As an `IconAction` it also
 * names itself on hover and on keyboard focus (WCAG 2.2 SC 1.4.13).
 */
export function ColorSchemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme('light');
  const dark = computedColorScheme === 'dark';

  return (
    <IconAction
      label={UI.colorSchemeToggle.name}
      // The fixed accessible name stays `Toggle colour scheme`; the tooltip states the effect
      // (`RULE-explain` rung 3, REQ-channel-035).
      tip="Switch light / dark"
      tipPosition="left"
      variant="default"
      size={44}
      onClick={() => setColorScheme(dark ? 'light' : 'dark')}
    >
      {dark ? <SunIcon size={20} /> : <MoonIcon size={20} />}
    </IconAction>
  );
}
