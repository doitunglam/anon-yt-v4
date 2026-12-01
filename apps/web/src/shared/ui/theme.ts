import {
  Badge,
  Button,
  Card,
  Select,
  Textarea,
  TextInput,
  createTheme,
  type MantineThemeOverride,
} from '@mantine/core';

/**
 * The single source of visual tokens (docs/ui-guide.md §2, RULE-theme-tokens).
 *
 * Every colour, font, radius and component default the app renders comes from here and from the
 * Mantine CSS variables it generates; components never hard-code hex/rgb values or their own
 * typography. Both colour schemes come from Mantine (`defaultColorScheme="auto"`), so nothing here
 * declares light or dark overrides.
 *
 * - Primary `blue`, success `teal`, warning `yellow`, danger `red`, neutral `gray` (palette roles).
 * - System sans and system monospace stacks, so no webfont request blocks first paint.
 * - `defaultRadius: 'md'`, and the shared component defaults the guide prescribes.
 * - `cursorType: 'pointer'`, so every stock interactive component Mantine paints from
 *   `--mantine-cursor-type` (`Button`, `Burger`, `NavLink`, `ActionIcon`, `CloseButton`, `Checkbox`,
 *   `Radio`, `Switch`, `Tabs.Tab`, `Pagination`, `Anchor`, `Select`) answers the pointer
 *   (`RULE-hover-feedback`, ui-checklist C6). Disabled components keep Mantine's `not-allowed`.
 */
export const theme: MantineThemeOverride = createTheme({
  primaryColor: 'blue',
  cursorType: 'pointer',
  fontFamily:
    "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  fontFamilyMonospace:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
  defaultRadius: 'md',
  components: {
    Button: Button.extend({
      defaultProps: {
        size: 'sm',
      },
    }),
    Card: Card.extend({
      defaultProps: {
        withBorder: true,
        padding: 'md',
        radius: 'md',
      },
    }),
    TextInput: TextInput.extend({
      defaultProps: {
        size: 'sm',
      },
    }),
    Textarea: Textarea.extend({
      defaultProps: {
        size: 'sm',
      },
    }),
    Select: Select.extend({
      defaultProps: {
        size: 'sm',
      },
    }),
    Badge: Badge.extend({
      defaultProps: {
        variant: 'light',
        radius: 'sm',
      },
    }),
  },
});
