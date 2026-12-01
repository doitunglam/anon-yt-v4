import type { CSSProperties } from 'react';
import {
  Box,
  Card,
  UnstyledButton,
  createVarsResolver,
  polymorphicFactory,
  useProps,
  useStyles,
  type BoxProps,
  type CardProps,
  type ElementProps,
  type MantineRadius,
  type PolymorphicFactory,
  type StylesApiProps,
  type UnstyledButtonProps,
} from '@mantine/core';
import { useHover, useMergedRef } from '@mantine/hooks';
import classes from './ClickableCard.module.css';

/** The selectors a caller may target with `classNames` / `styles` (`ClickableCard.classes`). */
export type ClickableCardStylesNames = 'root' | 'trigger' | 'layer';

/** The theme-driven hover surface, so a theme can recolour it without touching the CSS module. */
export type ClickableCardCssVariables = {
  root: '--cc-hover-bg' | '--cc-hover-border' | '--cc-hover-shadow';
};

/**
 * The card surface: Mantine's `Card` and its polymorphic `component`, so a caller renders an
 * `article`, a `section` or a `div` exactly as it would from `Card` itself.
 */
export interface ClickableCardProps
  extends
    Omit<CardProps, 'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes' | 'variant'>,
    StylesApiProps<ClickableCardFactory> {
  /** Radius of the surface. @default 'md' */
  radius?: MantineRadius;
}

export type ClickableCardFactory = PolymorphicFactory<{
  props: ClickableCardProps;
  defaultComponent: 'div';
  defaultRef: HTMLDivElement;
  ref: HTMLDivElement;
  stylesNames: ClickableCardStylesNames;
  vars: ClickableCardCssVariables;
}>;

/**
 * The card's one interactive target: a native `<button>` unless a caller needs another element.
 *
 * It is a Mantine `UnstyledButton`, so it keeps the stock focus ring and the `Enter`/`Space`
 * behaviour of a real button; the theme's `ClickableCardTrigger` entry gives every card trigger the
 * 44px touch floor below `sm`.
 */
export interface ClickableCardTriggerProps
  extends
    Omit<UnstyledButtonProps, 'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes'>,
    StylesApiProps<ClickableCardTriggerFactory>,
    ElementProps<'button'> {}

export type ClickableCardTriggerFactory = PolymorphicFactory<{
  props: ClickableCardTriggerProps;
  defaultComponent: 'button';
  defaultRef: HTMLButtonElement;
  ref: HTMLButtonElement;
  stylesNames: ClickableCardStylesNames;
}>;

/**
 * Content inside the card that must receive the pointer and the keyboard before the card's
 * stretched trigger surface — the truncated-text `HoverCard` target, for example.
 */
export interface ClickableCardLayerProps
  extends BoxProps, StylesApiProps<ClickableCardLayerFactory>, ElementProps<'span'> {}

export type ClickableCardLayerFactory = PolymorphicFactory<{
  props: ClickableCardLayerProps;
  defaultComponent: 'span';
  defaultRef: HTMLSpanElement;
  ref: HTMLSpanElement;
  stylesNames: ClickableCardStylesNames;
}>;

const defaultProps = {
  radius: 'md',
} satisfies Partial<ClickableCardProps>;

/**
 * The hover surface comes from the theme's tokens (`default-hover`, the neutral border step and
 * `shadow-xs`) rather than from a literal, and a theme swaps it with
 * `ClickableCard.extend({ vars: { root: { '--cc-hover-bg': … } } })`.
 */
const varsResolver = createVarsResolver<ClickableCardFactory>(() => ({
  root: {
    '--cc-hover-bg': 'var(--mantine-color-default-hover)',
    '--cc-hover-border': 'light-dark(var(--mantine-color-gray-6), var(--mantine-color-dark-3))',
    '--cc-hover-shadow': 'var(--mantine-shadow-xs)',
  },
}));

/**
 * The shared clickable card (docs/ui-guide.md §8 "Shared clickable components",
 * RULE-hover-feedback, RULE-mantine-full).
 *
 * Built with `polymorphicFactory` + `useProps` + `useStyles`, so it takes Mantine props
 * (`component`, style props, Styles API, `vars`, `classNames`, `styles`) and a theme default like
 * any stock component: `ClickableCard.extend({ defaultProps: { radius: 'lg' } })`.
 *
 * The whole card answers the pointer: its surface carries `cursor: pointer`, a theme-token hover
 * state (`background-color`, `border-color`, `box-shadow`, painted only where hovering exists), a
 * pressed state on `:active`, and Mantine's stock `:focus-visible` ring while anything inside is
 * focused (docs/ui-guide.md §8, ui-checklist C6/E2).
 *
 * The hovered state is mirrored into `data-hovered` by `useHover` because a CSS `:hover` rule is
 * painted only by the browser's own pointer: a synthetic pointer walk (testing-library
 * `userEvent.hover`) reports `mouseenter` but paints no `:hover`, so the surface would otherwise
 * look unchanged while its `cursor: pointer` already says it is interactive. Both selectors carry
 * the same declarations, and the mirrored one lives inside `@media (hover: hover)` too.
 */
const ClickableCardRoot = polymorphicFactory<ClickableCardFactory>((_props) => {
  const props = useProps('ClickableCard', defaultProps, _props);
  const {
    children,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    radius,
    ...others
  } = props;
  const { ref: hoverRef, hovered } = useHover<HTMLDivElement>();
  const mergedRef = useMergedRef(hoverRef, props.ref);

  const getStyles = useStyles<ClickableCardFactory>({
    name: 'ClickableCard',
    classes,
    props,
    className,
    style,
    classNames,
    styles,
    unstyled,
    vars,
    varsResolver,
    attributes,
  });

  return (
    <Card {...getStyles('root')} mod={{ hovered }} ref={mergedRef} radius={radius} {...others}>
      {children}
    </Card>
  );
});

ClickableCardRoot.displayName = 'ClickableCard';
ClickableCardRoot.classes = classes;
ClickableCardRoot.varsResolver = varsResolver;

/**
 * The card's one action: a native `<button>` whose transparent `::after` stretches over the card
 * (`position: absolute; inset: 0`). A pointer anywhere on the surface therefore activates that one
 * target, without the card becoming a clickable `div` (ui-checklist E5).
 */
const ClickableCardTrigger = polymorphicFactory<ClickableCardTriggerFactory>((_props) => {
  const props = useProps('ClickableCardTrigger', null, _props);
  const { children, classNames, className, style, styles, unstyled, vars, attributes, ...others } =
    props;

  const getStyles = useStyles<ClickableCardTriggerFactory>({
    name: ['ClickableCardTrigger', 'ClickableCard'],
    classes,
    props,
    className,
    style,
    classNames,
    styles,
    unstyled,
    vars,
    attributes,
    rootSelector: 'trigger',
  });

  return (
    <UnstyledButton {...getStyles('trigger', { focusable: true })} {...others}>
      {children}
    </UnstyledButton>
  );
});

ClickableCardTrigger.displayName = 'ClickableCardTrigger';
ClickableCardTrigger.classes = classes;

/**
 * Content inside the card that must receive the pointer and the keyboard before the card's
 * stretched trigger surface — the truncated-text `HoverCard` target, for example. It is a
 * focusable, non-interactive element, so `Tab` reaches it and opens the preview while the card
 * keeps exactly one button; it is lifted only where hovering exists, so on touch the tap still
 * reaches the card's own trigger and the full description lives on the detail route
 * (docs/ui-guide.md §9 "Hover layers on touch").
 */
const ClickableCardLayer = polymorphicFactory<ClickableCardLayerFactory>((_props) => {
  const props = useProps('ClickableCardLayer', null, _props);
  const { children, classNames, className, style, styles, unstyled, vars, attributes, ...others } =
    props;

  const getStyles = useStyles<ClickableCardLayerFactory>({
    name: ['ClickableCardLayer', 'ClickableCard'],
    classes,
    props,
    className,
    style,
    classNames,
    styles,
    unstyled,
    vars,
    attributes,
    rootSelector: 'layer',
  });

  return (
    <Box {...getStyles('layer', { focusable: true })} tabIndex={0} {...others}>
      {children}
    </Box>
  );
});

ClickableCardLayer.displayName = 'ClickableCardLayer';
ClickableCardLayer.classes = classes;

/**
 * `ClickableCard.Trigger` and `ClickableCard.Layer` are namespaced like `Card.Section`
 * (docs/ui-guide.md §8), so a caller reads one component with three parts. The sub-components are
 * registered in `theme.ts` without the dot (`ClickableCardTrigger`), which is what Mantine's
 * `Component.extend` reads for a nested component.
 */
export const ClickableCard = Object.assign(ClickableCardRoot, {
  Trigger: ClickableCardTrigger,
  Layer: ClickableCardLayer,
});

/** A style object a caller may pass where a selector-level override is simpler than a class. */
export type ClickableCardStyle = CSSProperties;
