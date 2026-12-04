import { useRef, type ReactNode } from 'react';
import {
  Badge,
  Popover,
  createVarsResolver,
  factory,
  useProps,
  useStyles,
  type BadgeProps,
  type ElementProps,
  type Factory,
  type StylesApiProps,
} from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import classes from './BadgeButton.module.css';

/** The selectors a caller may target with `classNames` / `styles`. */
export type BadgeButtonStylesNames = 'root';

/** The colour the badge hovers with, published per role so the CSS module never guesses. */
export type BadgeButtonCssVariables = {
  root: '--bb-bg-hover';
};

/** A structured detail shown on click/tap (`docs/ui-guide.md` §9 layer map). */
export interface BadgeButtonPopover {
  /** The structured detail shown on click/tap. */
  content: ReactNode;
  /** `data-testid` of the dropdown, from `shared/ui/test-ids.ts` when a test locates it. */
  dropdownTestId?: string;
}

/**
 * The props of the badge-as-a-button. The element is a `<button>`, so `disabled` and `onClick` are
 * the button's own, spread through `ElementProps<'button'>` like every other Mantine control that
 * renders a native button.
 */
export interface BadgeButtonProps
  extends
    Omit<
      BadgeProps,
      'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes' | 'variant' | 'children'
    >,
    StylesApiProps<BadgeButtonFactory>,
    ElementProps<'button', 'popover'> {
  /** The badge's role colour. @default 'gray' */
  color?: BadgeProps['color'];
  /** Mantine badge variant. @default 'light' */
  variant?: NonNullable<BadgeProps['variant']>;
  /** The badge text: a status, a count or an action name. */
  children?: ReactNode;
  /** The detail layer this badge opens on click/tap. Omit for a plain toggling action. */
  popover?: BadgeButtonPopover;
  /** `data-testid`, from `shared/ui/test-ids.ts` when a test locates it. */
  'data-testid'?: string;
  /** `data-status` of the underlying `<button>`, when the badge shows a state. */
  'data-status'?: string;
}

export type BadgeButtonFactory = Factory<{
  props: BadgeButtonProps;
  ref: HTMLButtonElement;
  stylesNames: BadgeButtonStylesNames;
  vars: BadgeButtonCssVariables;
  variant: NonNullable<BadgeProps['variant']>;
}>;

/**
 * The badge is a control, not a label, so the theme — not each call site — owns its 44px mobile
 * touch floor (`RULE-responsive`, ui-checklist B7) and its neutral default role.
 */
const defaultProps = {
  color: 'gray',
  variant: 'light',
  mih: { base: 44, sm: 'auto' },
  miw: { base: 44, sm: 'auto' },
} satisfies Partial<BadgeButtonProps>;

/**
 * `default`/`outline`/`transparent` badges sit on the neutral surface, so they hover on the neutral
 * token; a `light`/`filled` badge hovers on its own role colour's `-light-hover` step, which flips
 * with the scheme because the token does.
 */
const varsResolver = createVarsResolver<BadgeButtonFactory>((_theme, { variant, color }) => ({
  root: {
    '--bb-bg-hover':
      variant === 'default' || variant === 'outline' || variant === 'transparent'
        ? 'var(--mantine-color-default-hover)'
        : `var(--mantine-color-${color ?? 'gray'}-light-hover)`,
  },
}));

/**
 * A `Badge` that is a real `<button>` (`RULE-hover-feedback`, `RULE-layers`, RULE-mantine-full,
 * docs/ui-guide.md §8).
 *
 * Use it whenever a status or count badge opens a `Popover`, toggles a mode or triggers an action;
 * a read-only badge stays a plain `Badge`. Built as a Mantine `factory` component with `useProps`
 * and `useStyles`, so it takes the badge's own props, the Styles API and a theme default
 * (`BadgeButton.extend({ defaultProps: { size: 'lg' } })`) like any stock component.
 *
 * The button answers the pointer with `cursor: pointer`, the role colour's own `-light-hover` token
 * as its hover surface (so it flips with the scheme and keeps the badge's role colour), a pressed
 * state, the theme's shared 2px cobalt `:focus-visible` ring (`mantine-focus-auto`), and a 24×24px hit area at desktop sizes that becomes
 * a 44×44px touch target below `sm` (the theme's `BadgeButton` default, `RULE-responsive`).
 *
 * A badge that opens a structured detail (the layer map's `Popover`) gets that `Popover` here: it
 * opens on click/tap, `Escape` closes it from wherever focus is and returns focus to the badge, and
 * the same detail is reachable from the keyboard (`REQ-channel-027` M5).
 */
export const BadgeButton = factory<BadgeButtonFactory>((_props) => {
  const props = useProps('BadgeButton', defaultProps, _props);
  const {
    children,
    popover,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    color,
    variant,
    ref,
    onClick,
    ...badgeProps
  } = props;

  const getStyles = useStyles<BadgeButtonFactory>({
    name: 'BadgeButton',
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
    rootSelector: 'root',
  });

  const [detailOpened, detail] = useDisclosure(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // The detail is read-only and leaves focus on its trigger, so `Escape` is dismissed here rather
  // than by a focus trap: it closes from the trigger, the dropdown or anywhere else, and focus
  // goes back to the badge. The handler never swallows the key (`preventDefault: false`) and fires
  // wherever focus is (`tagsToIgnore: []`), so an enclosing `Modal` still closes on the same
  // `Escape` (ui-checklist E1).
  useHotkeys(
    [
      [
        'Escape',
        () => {
          if (!detailOpened) {
            return;
          }
          detail.close();
          triggerRef.current?.focus({ preventScroll: true });
        },
        { preventDefault: false },
      ],
    ],
    [],
  );

  const badge = (
    <Badge
      // `focusable` attaches the theme's focus class, so a keyboard focus paints the one shared 2px
      // cobalt ring every other control uses (ui-checklist E2). A stock `Badge` is a label and never
      // asks for it, which left the browser's own 1px ink outline on the pill.
      {...getStyles('root', { focusable: true })}
      {...badgeProps}
      ref={(node: HTMLButtonElement | null) => {
        triggerRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      }}
      component="button"
      type="button"
      tt="none"
      radius={badgeProps.radius ?? 'sm'}
      color={color}
      variant={variant}
      {...(popover ? { 'aria-haspopup': 'dialog' as const, 'aria-expanded': detailOpened } : {})}
      onClick={(event) => {
        onClick?.(event);
        // The detail layer is controlled, so this handler is the only thing that opens it.
        if (popover && !event.defaultPrevented) {
          detail.toggle();
        }
      }}
    >
      {children}
    </Badge>
  );

  if (!popover) {
    return badge;
  }

  return (
    <Popover
      opened={detailOpened}
      onChange={detail.set}
      position="bottom-start"
      withArrow
      shadow="md"
      width={240}
      // The panel is read-only and small: it appears at once, so the click answers immediately and
      // the layer is never present-but-invisible while a fade runs (ui-checklist E6, C6).
      transitionProps={{ duration: 0 }}
      // The badge keeps its own role and name; the dropdown is a read-only panel, not a dialog.
      withRoles={false}
    >
      <Popover.Target>{badge}</Popover.Target>
      <Popover.Dropdown data-testid={popover.dropdownTestId}>{popover.content}</Popover.Dropdown>
    </Popover>
  );
});

BadgeButton.displayName = 'BadgeButton';
BadgeButton.classes = classes;
BadgeButton.varsResolver = varsResolver;
