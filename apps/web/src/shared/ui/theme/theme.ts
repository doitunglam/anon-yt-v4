import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Checkbox,
  DEFAULT_THEME,
  Drawer,
  InputBase,
  Menu,
  Modal,
  NativeSelect,
  NavLink,
  NumberInput,
  Select,
  Tabs,
  Textarea,
  TextInput,
  Title,
  UnstyledButton,
  createTheme,
  defaultVariantColorsResolver,
  getPrimaryShade,
  luminance,
  parseThemeColor,
  type CSSVariablesResolver,
  type MantineColorsTuple,
  type MantineThemeOverride,
  type VariantColorsResolver,
} from '@mantine/core';
import { ActorChip } from '../primitives/ActorChip';
import { BadgeButton } from '../primitives/BadgeButton';
import { CategoryText } from '../primitives/CategoryText';
import { ClickableCard } from '../primitives/ClickableCard';
import { IconAction } from '../primitives/IconAction';
import { InfoTip } from '../primitives/InfoTip';
import themeClasses from './theme.module.css';

/**
 * The single source of visual tokens (docs/ui-guide.md §2, RULE-theme-tokens, "Contrast in both
 * schemes").
 *
 * Every colour, font, radius and component default the app renders comes from here and from the
 * Mantine CSS variables it generates; components never hard-code hex/rgb values or their own
 * typography. Both colour schemes come from Mantine (`defaultColorScheme="auto"`) and Mantine
 * derives every token from this file's palette, so the contrast work below is one palette, not a
 * pile of per-component overrides.
 *
 * - Primary `cobalt`, success `teal`, warning `yellow`, danger `red`, neutral `gray` (palette roles).
 * - Self-hosted Studio desk typefaces: Bricolage Grotesque for headings, Instrument Sans for UI,
 *   JetBrains Mono for keys (`@fontsource`, loaded by the two entry points).
 * - Soft radius family, and the shared component defaults the guide prescribes.
 * - `cursorType: 'pointer'`, so every stock interactive component Mantine paints from
 *   `--mantine-cursor-type` (`Button`, `Burger`, `NavLink`, `ActionIcon`, `CloseButton`, `Checkbox`,
 *   `Radio`, `Switch`, `Tabs.Tab`, `Pagination`, `Anchor`, `Select`) answers the pointer
 *   (`RULE-hover-feedback`, ui-checklist C6). Disabled components keep Mantine's `not-allowed`.
 */

/** WCAG AA for body text: every text pair in the theme is held to it in both schemes. */
const AA_TEXT = 4.5;

/**
 * WCAG's own luminous tipping point (0.179), not Mantine's 0.3: above it a step takes the dark
 * label, which is what makes a warm `filled` label read.
 */
const LUMINANCE_THRESHOLD = 0.179;

/** Parse a hex or `rgb()`/`rgba()` colour into its three channels. */
function channels(color: string): [number, number, number] {
  const value = color.trim();
  if (value.startsWith('#')) {
    const hex = value.length === 4 ? value.slice(1).replace(/./g, (c) => c + c) : value.slice(1);
    return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
  }
  const match = value.match(/rgba?\(([^)]+)\)/);
  const [r = 0, g = 0, b = 0] = (match?.[1] ?? '')
    .split(',')
    .slice(0, 3)
    .map((part) => Number.parseFloat(part));
  return [r, g, b];
}

/** A channel triple back to a `#rrggbb` string (what Mantine expects in a palette). */
function toHex(rgb: [number, number, number]): string {
  return `#${rgb
    .map((value) =>
      Math.round(Math.min(255, Math.max(0, value)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** The WCAG relative-contrast ratio of two colours. */
function contrastRatio(a: string, b: string): number {
  const sorted = [luminance(a), luminance(b)].sort((left, right) => right - left);
  const hi = sorted[0] ?? 0;
  const lo = sorted[1] ?? 0;
  return (hi + 0.05) / (lo + 0.05);
}

/** True when `foreground` reaches `threshold` on every one of `backgrounds`. */
function readsOn(foreground: string, backgrounds: string[], threshold: number): boolean {
  return backgrounds.every((background) => contrastRatio(foreground, background) >= threshold);
}

/**
 * The nearest neighbour of one palette step that reaches `threshold` against every one of
 * `backgrounds`: towards black in the light scheme, towards white in the dark one. The hue is kept,
 * so the result still reads as the same role instead of as an invented colour.
 *
 * Mantine's palettes are tuned for *tinted surfaces*, not for labels, and a handful of the tokens it
 * derives land on a step that cannot carry text: `yellow-9` on `yellow-1` is 2.7:1 (a `light`
 * badge's label), `gray-6` is 3.3:1 on white (`--mantine-color-dimmed`), `red-6` is 3.3:1 on white
 * (validation text), and `dark-2` is 4.0:1 on the dark card surface.
 */
function readableStep(
  step: string,
  backgrounds: string[],
  scheme: 'light' | 'dark',
  threshold: number = AA_TEXT,
): string {
  if (readsOn(step, backgrounds, threshold)) {
    return step;
  }
  const [r, g, b] = channels(step);
  for (let amount = 0.05; amount <= 0.95; amount += 0.05) {
    const candidate =
      scheme === 'light'
        ? toHex([r * (1 - amount), g * (1 - amount), b * (1 - amount)])
        : toHex([r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount]);
    if (readsOn(candidate, backgrounds, threshold)) {
      return candidate;
    }
  }
  return scheme === 'light' ? DEFAULT_THEME.black : DEFAULT_THEME.white;
}

/** The palette with one step replaced (Mantine merges a colour array whole, so this is a copy). */
function withStep(shades: MantineColorsTuple, index: number, value: string): MantineColorsTuple {
  return shades.map((shade, shadeIndex) =>
    shadeIndex === index ? value : shade,
  ) as unknown as MantineColorsTuple;
}

const BASE = DEFAULT_THEME.colors;
const WHITE = DEFAULT_THEME.white;

/**
 * The Studio desk accent (`docs/ui-guide.md` §2, §12.1): one cobalt family at hue ≈ 232°, from a
 * cool paper tint to a deep ink step. The tuple is built from channel triples rather than typed as
 * hex so the palette stays a token derivation (`theme.ts`) like the rest of this file, and
 * `contrastPalette` still checks it against the palette rules.
 *
 * `-8` is the filled-control step and carries Mantine's white label at 7.5:1; `-9` is the hover step
 * and is darker again, so the label keeps reading while the pointer is on the button.
 */
const COBALT_STEPS: Array<[number, number, number]> = [
  [239, 241, 254],
  [226, 230, 253],
  [198, 205, 250],
  [162, 172, 246],
  [126, 140, 240],
  [94, 109, 232],
  [74, 91, 224],
  [59, 77, 216],
  [47, 67, 204],
  [37, 54, 168],
];

const COBALT = COBALT_STEPS.map(toHex) as unknown as MantineColorsTuple;

/**
 * Graphite ink (`docs/ui-guide.md` §12.1 "Ink: graphite, not `#000`"). Mantine paints light-scheme
 * body text, `default` labels and `--mantine-color-black` from `theme.black`, so this one token turns
 * every pure-black surface of the light scheme into the prototype's graphite.
 */
const GRAPHITE = toHex([24, 28, 36]);

/**
 * The Studio desk dark palette (`docs/ui-guide.md` §12.1): a blue-biased graphite ramp in place of
 * Mantine's neutral greys. Mantine reads each step for one dark-scheme role, so the ramp is laid out
 * by that role:
 *
 * - `-0` off-white ink (`--mantine-color-text`), `-1` secondary ink, `-2` dimmed, `-3` placeholder
 *   and disabled labels (`-2`/`-3` are then held to AA by `contrastPalette`);
 * - `-4` borders, `-5` `default-hover`, `-6` the raised card / `default` control surface;
 * - `-7` `--mantine-color-body`: header, navbar, modals, menus and popovers (the `#161920` surface);
 * - `-8` the page ground behind the cards (the `#0E1014` near-black), `-9` the deepest shadow step.
 */
const STUDIO_DARK_STEPS: Array<[number, number, number]> = [
  [233, 235, 241],
  [201, 206, 216],
  [149, 156, 170],
  [122, 129, 144],
  [52, 57, 69],
  [38, 42, 51],
  [27, 30, 38],
  [22, 25, 32],
  [14, 16, 20],
  [9, 11, 14],
];

const STUDIO_DARK = STUDIO_DARK_STEPS.map(toHex) as unknown as MantineColorsTuple;

/**
 * The step a `filled` control uses: it must carry Mantine's white label in both schemes, and
 * `autoContrast` flips that label to black for any step above WCAG's 0.179 tipping point. A stock
 * step can land just above it (Mantine's own `red-8` is 0.1827 with white at 4.5:1), which is what
 * turned the danger button into a pale surface with a black label. Such a step is nudged down
 * inside its own hue — never lightened — until it sits below the tipping point and still reaches AA
 * against white. Warm roles (`yellow-8`, `teal-8`, …) stay above the tipping point on purpose: they
 * read with the dark label Mantine picks, and moving them would rewrite their hue.
 */
function filledStep(step: string): string {
  const carriesWhite = () =>
    luminance(step) <= LUMINANCE_THRESHOLD && contrastRatio(step, WHITE) >= AA_TEXT;
  if (carriesWhite()) {
    return step;
  }
  const [r, g, b] = channels(step);
  for (let amount = 0.02; amount <= 0.5; amount += 0.02) {
    const candidate = toHex([r * (1 - amount), g * (1 - amount), b * (1 - amount)]);
    if (luminance(candidate) <= LUMINANCE_THRESHOLD && contrastRatio(candidate, WHITE) >= AA_TEXT) {
      return candidate;
    }
  }
  return step;
}

/**
 * The palette Mantine derives its contrast-sensitive tokens from, with each faint step replaced by
 * the one that reads (ui-checklist F3). Every entry keeps the role Mantine already gave it and only
 * moves the step, so a scheme flip still repaints everything from one palette:
 *
 * - every role's `-9` becomes the step that carries a readable `light`-variant label on that role's
 *   `-1`/`-2` tints (`--mantine-color-<role>-light-color`);
 * - `gray-6` becomes the step that makes `--mantine-color-dimmed` read on the page and card
 *   surfaces (metadata, counts and timestamps), and `gray-5` the step that does the same for
 *   placeholders and disabled labels;
 * - `red-6`/`teal-8` become the steps that make `--mantine-color-error` and
 *   `--mantine-color-success` read on white;
 * - `red-8` becomes the step that carries a white label on a `filled` danger button
 *   (`filledStep`), because the stock step is a hair above WCAG's tipping point;
 * - `dark-2` and `dark-3` do the same for the dark scheme's dimmed and placeholder tokens, on the
 *   Studio desk graphite ramp (`STUDIO_DARK`) rather than Mantine's neutral greys.
 *
 * Surface and border steps (`gray-3`/`gray-4`, `dark-4`/`dark-5`) stay exactly as the palette ships
 * them: they are decorative edges rather than text, and moving them repaints every card, divider and
 * skeleton for no readability gain.
 *
 * The steps are chosen by contrast, not typed in, so a palette change re-derives them.
 */
function contrastPalette(): MantineThemeOverride['colors'] {
  const overrides: Record<string, MantineColorsTuple> = { cobalt: COBALT };
  const roles = [
    ...(Object.entries(BASE) as Array<[string, MantineColorsTuple]>),
    ['cobalt', COBALT] as [string, MantineColorsTuple],
  ];

  for (const [name, shades] of roles) {
    const label = readableStep(shades[9], [shades[1], shades[2]], 'light');
    if (label !== shades[9]) {
      overrides[name] = withStep(shades, 9, label);
    }
  }

  const gray = overrides.gray ?? BASE.gray;
  overrides.gray = withStep(gray, 6, readableStep(gray[6], [WHITE, gray[0], gray[1]], 'light'));
  overrides.gray = withStep(
    overrides.gray,
    5,
    readableStep(gray[5], [WHITE, gray[1], gray[2]], 'light'),
  );

  const red = overrides.red ?? BASE.red;
  overrides.red = withStep(red, 6, readableStep(red[6], [WHITE, gray[0]], 'light'));
  overrides.red = withStep(overrides.red, 8, filledStep(red[8]));

  const teal = overrides.teal ?? BASE.teal;
  overrides.teal = withStep(teal, 8, readableStep(teal[8], [WHITE, gray[0]], 'light'));

  // The dimmed token sits on every dark surface, the page ground (`-8`) included; the placeholder
  // and disabled label on the input and hover surfaces.
  const dark = STUDIO_DARK;
  overrides.dark = withStep(
    dark,
    2,
    readableStep(dark[2], [dark[5], dark[6], dark[7], dark[8]], 'dark'),
  );
  overrides.dark = withStep(overrides.dark, 3, readableStep(dark[3], [dark[5], dark[6]], 'dark'));

  return overrides as MantineThemeOverride['colors'];
}

/**
 * Mantine's own variant resolver, with the one correction the light-scheme label needs (ui-checklist
 * F3): a `filled` control's hover step is the *next darker* step instead of the next lighter one, so
 * a label that reads on the base step keeps reading while the pointer is on it. Every other
 * variant, colour and scheme is Mantine's own result, unchanged.
 */
const readableVariantColors: VariantColorsResolver = (input) => {
  const colors = defaultVariantColorsResolver(input);
  if (input.variant !== 'filled') {
    return colors;
  }
  const parsed = parseThemeColor({
    color: input.color ?? input.theme.primaryColor,
    theme: input.theme,
  });
  if (!parsed.isThemeColor) {
    return colors;
  }
  const shade = parsed.shade ?? getPrimaryShade(input.theme, 'light');
  const hoverShade = Math.min(shade + 1, 9);
  return {
    ...colors,
    hover: `var(--mantine-color-${parsed.color}-${hoverShade})`,
  };
};

/**
 * Studio desk ground token (`docs/ui-guide.md` §12.1), resolved per scheme from the
 * palette above so it flips with it and stays a token rather than a literal:
 *
 * `--app-color-ground` is the page ground behind the cards (`AppShell.Main`, `theme.module.css`
 * `.bodyGround`): cool paper `gray-1` in light, the blue-biased near-black `dark-8` in dark. Cards
 * stay Mantine's own white / graphite `dark-6`, and `--mantine-color-body` (header, navbar, modals,
 * menus) white / graphite `dark-7`, so the ground is one clear step below every surface. Both entry
 * points (`main.tsx`, Storybook's `preview.tsx`) pass this resolver to `MantineProvider`.
 */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    '--app-color-ground': 'var(--mantine-color-gray-1)',
  },
  dark: {
    '--app-color-ground': 'var(--mantine-color-dark-8)',
  },
});

/**
 * Badge sizes Mantine types in fixed pixels below the Studio desk type floor (`xs` 9px, `sm` 10px,
 * `md` 11px). They read the theme's `xs` step instead (13px), so no badge — status pill, plan
 * problem or count — renders under 12.5px (`docs/ui-guide.md` §12.1).
 */
const BADGE_FLOOR_SIZES = new Set<unknown>([undefined, 'xs', 'sm', 'md']);

export const theme: MantineThemeOverride = createTheme({
  respectReducedMotion: true,
  primaryColor: 'cobalt',
  black: GRAPHITE,
  cursorType: 'pointer',
  // `filled` controls read the primary shade: white on `blue-8` is 4.2:1 on the button's own hover
  // step too, and the `-8` step is the first one that reads as link text on white, where the stock
  // `-6` is 3.6:1. `autoContrast` then picks black or white per colour, which is what keeps the
  // warm roles (`yellow-8`, `teal-8`, `green-8`, `orange-8`) readable.
  primaryShade: { light: 8, dark: 8 },
  autoContrast: true,
  // WCAG's own luminous tipping point (0.179), not Mantine's 0.3: above it a step takes the dark
  // label, which is what makes a warm `filled` label read.
  luminanceThreshold: 0.179,
  // A `filled` control steps *darker* on hover in both schemes, so the label Mantine picked for the
  // base step still reads on the hover step (`blue-8`→`blue-9` is 6.1:1 with white, where the stock
  // `-filled-hover` of `blue-7` drops it to 4.2:1 and `teal-7` would flip a dark label to 3.1:1).
  variantColorResolver: readableVariantColors,
  colors: contrastPalette(),
  // Studio desk typefaces (`docs/ui-guide.md` §12.1), self-hosted through `@fontsource` so first
  // paint never waits on a CDN. The variable Bricolage package registers the family under its
  // "Variable" suffix, which is why both spellings are listed: the loaded face resolves first and
  // the plain name is the fallback a caller may already have.
  fontFamily: "'Instrument Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
  fontFamilyMonospace: "'JetBrains Mono', ui-monospace, Menlo, monospace",
  headings: {
    fontFamily:
      "'Bricolage Grotesque Variable', 'Bricolage Grotesque', 'Instrument Sans', system-ui, sans-serif",
    fontWeight: '650',
    sizes: {
      h1: { fontSize: '32px', lineHeight: '1.1', fontWeight: '750' },
      h2: { fontSize: '19px', lineHeight: '1.25', fontWeight: '650' },
      h3: { fontSize: '16px', lineHeight: '1.5', fontWeight: '650' },
    },
  },
  // Studio desk type scale (`docs/ui-guide.md` §12.1): meta `13px` is the floor ("nothing under
  // 12.5px"), body `15px`, and every step above stays larger than the one below it. Mantine reads
  // `xs` for its smallest stock text (`size="xs"` `Text`, the step-header `SegmentedControl`s,
  // `Code`, input descriptions), so raising it lifts the whole floor in one place; the one stock
  // component typed in fixed pixels below it is `Badge` (see `Badge.extend` below).
  fontSizes: {
    xs: '0.8125rem',
    sm: '0.875rem',
    md: '0.9375rem',
    lg: '1.0625rem',
    xl: '1.25rem',
  },
  // Soft radius family (`docs/ui-guide.md` §12.1): 6px controls, 10px rows and inputs, 14px cards,
  // 18px modals and large avatar tiles.
  radius: {
    xs: '6px',
    sm: '10px',
    md: '14px',
    lg: '18px',
    xl: '22px',
  },
  defaultRadius: 'md',
  components: {
    Button: Button.extend({
      // A disabled button keeps a visible surface and border in both schemes instead of blending
      // into the card behind it (`theme.module.css`; the label is held to AA on that surface).
      classNames: {
        root: `${themeClasses.disabledSurface} ${themeClasses.noTransition} ${themeClasses.touchButton}`,
      },
      defaultProps: {
        size: 'sm',
        radius: 'xs',
      },
    }),
    ActionIcon: ActionIcon.extend({
      classNames: { root: themeClasses.noTransition },
      defaultProps: {
        radius: 'xs',
      },
    }),
    UnstyledButton: UnstyledButton.extend({
      classNames: { root: themeClasses.noTransition },
    }),
    Title: Title.extend({
      classNames: { root: themeClasses.title },
    }),
    Card: Card.extend({
      defaultProps: {
        withBorder: true,
        padding: 'md',
        radius: 'md',
        // Studio desk cards are raised by surface and border, never a resting shadow
        // (`RULE-taste` §12.1). A shadow stays a layer token (`Menu`, `Popover`, `Modal`).
        shadow: 'none',
      },
    }),
    TextInput: TextInput.extend({
      classNames: { input: `${themeClasses.noTransition} ${themeClasses.touchInput}` },
      defaultProps: {
        size: 'sm',
        radius: 'sm',
      },
    }),
    Textarea: Textarea.extend({
      classNames: { input: themeClasses.noTransition },
      defaultProps: {
        size: 'sm',
        radius: 'sm',
      },
    }),
    Select: Select.extend({
      classNames: { input: `${themeClasses.noTransition} ${themeClasses.touchInput}` },
      defaultProps: {
        size: 'sm',
        radius: 'sm',
      },
    }),
    NativeSelect: NativeSelect.extend({
      classNames: { input: `${themeClasses.noTransition} ${themeClasses.touchInput}` },
      defaultProps: {
        size: 'sm',
        radius: 'sm',
      },
    }),
    NumberInput: NumberInput.extend({
      classNames: {
        input: `${themeClasses.noTransition} ${themeClasses.touchInput}`,
        controls: themeClasses.desktopOnlyControls,
      },
      defaultProps: {
        size: 'sm',
        radius: 'sm',
      },
    }),
    InputBase: InputBase.extend({
      classNames: { input: `${themeClasses.noTransition} ${themeClasses.touchInput}` },
      defaultProps: {
        size: 'sm',
        radius: 'sm',
      },
    }),
    Checkbox: Checkbox.extend({
      classNames: {
        body: themeClasses.touchCheckboxBody,
        label: themeClasses.touchCheckboxLabel,
      },
    }),
    Badge: Badge.extend({
      defaultProps: {
        variant: 'light',
        radius: 'sm',
      },
      vars: (_theme, props) =>
        BADGE_FLOOR_SIZES.has(props.size)
          ? { root: { '--badge-fz': 'var(--mantine-font-size-xs)' } }
          : { root: {} },
    }),
    // Every modal and drawer title is a display-face heading (`<h2>`), as in the prototype's
    // modal header, rather than plain body text (`theme.module.css` `.overlayTitle`).
    Modal: Modal.extend({
      classNames: { title: themeClasses.overlayTitle },
      defaultProps: {
        radius: 'lg',
      },
    }),
    ModalRoot: Modal.Root.extend({
      defaultProps: {
        radius: 'lg',
      },
    }),
    ModalContent: Modal.Content.extend({
      defaultProps: {
        radius: 'lg',
      },
    }),
    Drawer: Drawer.extend({
      classNames: { title: themeClasses.overlayTitle },
      defaultProps: {
        radius: 0,
      },
    }),
    DrawerContent: Drawer.Content.extend({
      defaultProps: {
        radius: 0,
      },
    }),
    // The active navigation item is a subtle cobalt tint with cobalt ink in both schemes, not the
    // saturated `light`-variant block Mantine derives for dark (`theme.module.css` `.navLink`).
    NavLink: NavLink.extend({
      classNames: { root: `${themeClasses.navLink} ${themeClasses.noTransition}` },
    }),
    // The shared clickable components (docs/ui-guide.md §8) take their defaults from the theme, like
    // a stock Mantine component, so no page restates the 44px mobile touch floor
    // (`RULE-responsive`, ui-checklist B7). Their sub-components are registered without the dot,
    // which is how Mantine's `Component.extend` addresses a nested component.
    ClickableCard: ClickableCard.extend({
      defaultProps: {
        radius: 'md',
        padding: 'md',
      },
    }),
    ClickableCardTrigger: ClickableCard.Trigger.extend({
      defaultProps: {
        mih: { base: 44, sm: 'auto' },
        miw: { base: 44, sm: 'auto' },
      },
    }),
    // A card's secondary layer is a `HoverCard` target on the shared 44px mobile floor too: it holds
    // a two-line clamped description (~40px), so without the floor the one tap and one `Tab` stop on
    // the card would land on a 20–40px band. The clamp keeps its two lines and the text stays
    // top-aligned; only the target beneath it takes the floor (`RULE-responsive`, ui-checklist B7).
    ClickableCardLayer: ClickableCard.Layer.extend({
      defaultProps: {
        mih: { base: 44, sm: 'auto' },
      },
    }),
    BadgeButton: BadgeButton.extend({
      defaultProps: {
        variant: 'light',
        color: 'gray',
        mih: { base: 44, sm: 'auto' },
        miw: { base: 44, sm: 'auto' },
      },
    }),
    IconAction: IconAction.extend({
      defaultProps: {
        variant: 'subtle',
        mih: { base: 44, sm: 'auto' },
        miw: { base: 44, sm: 'auto' },
      },
    }),
    // Studio desk token forms (`RULE-token-forms`, docs/ui-guide.md §12.4). Category text is a
    // plain icon + word, the actor chip is a round avatar chip, and the info trigger keeps its
    // compact 22px box while taking the 44px touch floor below `sm`. Each is a `factory`
    // component with Styles API, so a caller can still override any of it.
    CategoryText: CategoryText.extend({}),
    ActorChip: ActorChip.extend({
      defaultProps: {
        mih: { base: 44, sm: 'auto' },
        miw: { base: 44, sm: 'auto' },
      },
    }),
    InfoTip: InfoTip.extend({
      defaultProps: {
        mih: { base: 44, sm: 22 },
        miw: { base: 44, sm: 22 },
      },
    }),
    // A `Tabs.Tab` is a control the owner taps, so it takes the same 44px mobile floor as a button
    // (`RULE-responsive`, ui-checklist B7) instead of Mantine's 36px default.
    TabsTab: Tabs.Tab.extend({
      defaultProps: {
        mih: { base: 44, sm: 'auto' },
      },
    }),
    // A `Menu.Item` is a tap target too (`Move up` / `Move down` on an output row), and Mantine's
    // default item is ~35px tall. The floor is a theme default rather than one page's override, so
    // every menu in the app clears WCAG 2.5.8's 44px on a phone (`RULE-responsive`, ui-checklist B7).
    MenuItem: Menu.Item.extend({
      defaultProps: {
        mih: { base: 44, sm: 'auto' },
      },
    }),
  },
});
