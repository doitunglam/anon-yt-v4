import { useState, type ElementType, type MouseEvent, type ReactNode } from 'react';
import {
  Box,
  Card,
  UnstyledButton,
  type BoxProps,
  type CardProps,
  type ElementProps,
  type UnstyledButtonProps,
} from '@mantine/core';
import classes from './ClickableCard.module.css';

/** The card surface: a Mantine `Card` that may render as another element (`article`, `section`). */
export type ClickableCardProps = CardProps &
  ElementProps<'div'> & {
    component?: ElementType;
  };

/** The card's one interactive target: a native `<button>` unless a caller needs another element. */
export type ClickableCardTriggerProps = UnstyledButtonProps &
  ElementProps<'button'> & {
    component?: ElementType;
  };

function withClass(base: string | undefined, extra: string | undefined): string | undefined {
  return [base, extra].filter(Boolean).join(' ') || undefined;
}

/**
 * The shared clickable card (docs/ui-guide.md §8 "Shared clickable components",
 * RULE-hover-feedback).
 *
 * The whole card answers the pointer: its surface carries `cursor: pointer`, a theme-token hover
 * state (`background-color`, `border-color`, `box-shadow` — never a colour literal) painted only
 * where hovering exists (`@media (hover: hover)`, so a touchscreen never keeps it stuck), a pressed
 * state on `:active`, and a `:focus-visible` ring while anything inside it has keyboard focus
 * (docs/ui-guide.md §8, ui-checklist C6/E2).
 *
 * The card's one action is `ClickableCard.Trigger`: a native `<button>`, so `Enter`/`Space` and
 * screen-reader semantics stay stock, whose transparent `::after` stretches over the card
 * (`position: absolute; inset: 0`). A pointer anywhere on the surface therefore activates that one
 * target, without the card becoming a clickable `<div>` (ui-checklist E5).
 *
 * The hovered state is mirrored into `data-hovered` because a CSS `:hover` rule is painted only by
 * the browser's own pointer: a synthetic pointer walk (testing-library `userEvent.hover`,
 * docs/ui-guide.md §7) reports `mouseenter` but paints no `:hover`, so the surface would otherwise
 * look unchanged while its `cursor: pointer` already says it is interactive. Both selectors carry
 * the same declarations, and the mirrored one lives inside `@media (hover: hover)` too.
 */
function ClickableCardRoot({
  children,
  className,
  onMouseEnter,
  onMouseLeave,
  ...others
}: ClickableCardProps): ReactNode {
  const [hovered, setHovered] = useState(false);

  return (
    <Card
      {...(others as CardProps)}
      className={withClass(classes.card, className)}
      data-hovered={hovered ? '' : undefined}
      onMouseEnter={(event: MouseEvent<HTMLDivElement>) => {
        setHovered(true);
        onMouseEnter?.(event);
      }}
      onMouseLeave={(event: MouseEvent<HTMLDivElement>) => {
        setHovered(false);
        onMouseLeave?.(event);
      }}
    >
      {children}
    </Card>
  );
}

/** The card's one action: a native button whose surface covers the whole card. */
function ClickableCardTrigger({
  children,
  className,
  ...others
}: ClickableCardTriggerProps): ReactNode {
  return (
    <UnstyledButton
      {...(others as UnstyledButtonProps)}
      className={withClass(classes.trigger, className)}
    >
      {children}
    </UnstyledButton>
  );
}

/**
 * Content inside the card that must receive the pointer and the keyboard before the card's
 * stretched trigger surface — the truncated-text `HoverCard` target, for example. It is a
 * focusable, non-interactive element (a `span` with `tabIndex`), so `Tab` reaches it and opens the
 * preview while the card keeps exactly one button; it is lifted only where hovering exists, so on
 * touch the tap still reaches the card's own trigger and the full description lives on the detail
 * route (`docs/ui-guide.md` §9 "Hover layers on touch").
 */
function ClickableCardLayer({
  children,
  className,
  ...others
}: BoxProps & ElementProps<'span'>): ReactNode {
  return (
    <Box component="span" tabIndex={0} {...others} className={withClass(classes.above, className)}>
      {children}
    </Box>
  );
}

export const ClickableCard = Object.assign(ClickableCardRoot, {
  Trigger: ClickableCardTrigger,
  Layer: ClickableCardLayer,
});
