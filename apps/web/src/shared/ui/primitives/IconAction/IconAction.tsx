import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  ActionIcon,
  Popover,
  Tooltip,
  factory,
  useProps,
  useStyles,
  type ActionIconProps,
  type Factory,
  type StylesApiProps,
  type TooltipProps,
} from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import classes from './IconAction.module.css';

/** The selectors a caller may target with `classNames` / `styles`. */
export type IconActionStylesNames = 'root';

/** A structured detail shown on click/tap (`docs/ui-guide.md` §9 layer map). */
export interface IconActionPopover {
  /** The structured detail shown on click/tap. */
  content: ReactNode;
  /** `data-testid` of the dropdown, from `shared/ui/test-ids.ts` when a test locates it. */
  dropdownTestId?: string;
}

export interface IconActionProps
  extends
    Omit<
      ActionIconProps,
      'children' | 'aria-label' | 'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes'
    >,
    StylesApiProps<IconActionFactory> {
  /** The action's name: the `ActionIcon` `aria-label` and the tooltip's fallback text. */
  label: string;
  /**
   * The consequence sentence the tooltip shows, when it differs from the action's name
   * (`RULE-explain` rung 3: `Toggle colour scheme` is renamed only by its tooltip
   * `Switch light / dark`, never by the accessible name). @default label
   */
  tip?: string;
  /** Preferred placement for the action's tooltip. */
  tipPosition?: TooltipProps['position'];
  /**
   * Show the tip when a finger taps the button (`RULE-explain`, touch rung) for a button whose tap
   * does nothing else, such as a drag handle: a quick tap explains it, while a long press stays free
   * for the drag. The tip closes after a few seconds or on the next press anywhere.
   */
  explainOnTap?: boolean;
  children: ReactNode;
  /** The action the button performs. Omitted when it opens `popover` instead. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The detail layer this action opens on click/tap. */
  popover?: IconActionPopover;
  /** Mantine action-icon variant. @default 'subtle' */
  variant?: ActionIconProps['variant'];
}

export type IconActionFactory = Factory<{
  props: IconActionProps;
  ref: HTMLButtonElement;
  stylesNames: IconActionStylesNames;
}>;

/**
 * An icon-only action is a mobile target before anything else, so the theme owns its 44px touch
 * floor (`RULE-responsive`, ui-checklist B7) instead of every call site repeating it.
 */
/** How long a tap- or long-press-opened tip stays, and touch thresholds. */
const TAP_TIP_MS = 3500;
const TAP_MAX_MS = 400;
const LONG_PRESS_MS = 500;
const TAP_SLOP_PX = 8;

const defaultProps = {
  variant: 'subtle',
  mih: { base: 44, sm: 'auto' },
  miw: { base: 44, sm: 'auto' },
} satisfies Partial<IconActionProps>;

/**
 * One icon-only action (`RULE-hover-feedback`, `RULE-layers`, RULE-mantine-full,
 * docs/ui-guide.md §8).
 *
 * Built as a Mantine `factory` component (`useProps` + `useStyles`), so it takes the Stock
 * `ActionIcon` props, the Styles API and a theme default (`IconAction.extend({ defaultProps: … })`)
 * like any stock component.
 *
 * Mantine's `ActionIcon` already paints a token-backed hover surface, a pressed state and the stock
 * `:focus-visible` ring; this wrapper adds what an icon alone cannot carry:
 *
 * - a `Tooltip` naming the action on pointer hover AND on keyboard focus, which stays open while
 *   the pointer is over it and closes on `Escape` (WCAG 2.2 SC 1.4.13). The label is the
 *   `aria-label` too, so the visible and the accessible name can never drift apart;
 * - a 44×44px touch target below `sm` (`RULE-responsive`, ui-checklist B7).
 *
 * An action that opens a structured detail (the layer map's `Popover`) passes `popover` instead of
 * `onClick`: one trigger shows its label on hover and its detail on click/tap. The detail is
 * read-only, so focus stays on the trigger; `Escape` closes it from wherever focus is and returns
 * focus to the trigger (`REQ-channel-027` M5). That layer is controlled here, so the trigger is the
 * only thing that opens it and the label layer steps aside while it is open.
 */
export const IconAction = factory<IconActionFactory>((_props) => {
  const props = useProps('IconAction', defaultProps, _props);
  const {
    label,
    tip,
    tipPosition = 'top',
    explainOnTap,
    children,
    popover,
    onClick,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    variant,
    ref,
    ...actionProps
  } = props;

  const getStyles = useStyles<IconActionFactory>({
    name: 'IconAction',
    classes,
    props,
    className,
    style,
    classNames,
    styles,
    unstyled,
    vars,
    attributes,
    rootSelector: 'root',
  });

  const [detailOpened, detail] = useDisclosure(false);
  const [tapOpened, setTapOpened] = useState(false);
  const tapOpenedRef = useRef(false);
  tapOpenedRef.current = tapOpened;
  const pressRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => () => clearLongPress(), []);

  useEffect(() => {
    if (!tapOpened) {
      return undefined;
    }
    const timer = window.setTimeout(() => setTapOpened(false), TAP_TIP_MS);
    const close = () => setTapOpened(false);
    document.addEventListener('pointerdown', close, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', close, true);
    };
  }, [tapOpened]);

  // A caller may pass DOM handlers through `...actionProps` (e.g. a drag handle's props); keep them.
  const domProps = actionProps as Partial<React.ButtonHTMLAttributes<HTMLButtonElement>>;
  const tapHandlers = explainOnTap
    ? {
        onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
          clearLongPress();
          if (event.pointerType === 'touch') {
            pressRef.current = { x: event.clientX, y: event.clientY, at: event.timeStamp };
            longPressTimerRef.current = window.setTimeout(() => {
              longPressTimerRef.current = null;
              pressRef.current = null;
              setTapOpened(true);
            }, LONG_PRESS_MS);
          } else {
            pressRef.current = null;
          }
          domProps.onPointerDown?.(event);
        },
        onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
          const press = pressRef.current;
          if (
            press &&
            event.pointerType === 'touch' &&
            Math.hypot(event.clientX - press.x, event.clientY - press.y) >= TAP_SLOP_PX
          ) {
            clearLongPress();
            pressRef.current = null;
          }
          domProps.onPointerMove?.(event);
        },
        onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
          clearLongPress();
          const press = pressRef.current;
          pressRef.current = null;
          if (
            press &&
            event.pointerType === 'touch' &&
            event.timeStamp - press.at < TAP_MAX_MS &&
            Math.hypot(event.clientX - press.x, event.clientY - press.y) < TAP_SLOP_PX
          ) {
            setTapOpened(true);
          }
          domProps.onPointerUp?.(event);
        },
        onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
          clearLongPress();
          pressRef.current = null;
          domProps.onPointerCancel?.(event);
        },
      }
    : {};
  const triggerRef = useRef<HTMLButtonElement>(null);

  // The detail keeps focus on its trigger, so `Escape` is dismissed here rather than by a focus
  // trap: it closes from the trigger, the dropdown or anywhere else, and focus goes back. The
  // handler never swallows the key (`preventDefault: false`) and fires wherever focus is
  // (`tagsToIgnore: []`), so a `Modal` this icon lives in still closes on the same `Escape`
  // (ui-checklist E1) and the layer above it closes first.
  useHotkeys(
    [
      [
        'Escape',
        () => {
          if (tapOpenedRef.current) {
            setTapOpened(false);
          }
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

  const button = (
    <ActionIcon
      {...getStyles('root')}
      {...actionProps}
      {...tapHandlers}
      ref={(node: HTMLButtonElement | null) => {
        triggerRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      }}
      variant={variant}
      aria-label={label}
      aria-haspopup={popover ? 'dialog' : undefined}
      aria-expanded={popover ? detailOpened : undefined}
      onClick={(event) => {
        if (popover) {
          // The detail layer is controlled, so this trigger is the only thing that opens it.
          detail.toggle();
          return;
        }
        onClick?.(event);
      }}
    >
      {children}
    </ActionIcon>
  );

  const labelled = (
    <Tooltip
      label={tip ?? label}
      position={tipPosition}
      withArrow
      openDelay={350}
      multiline
      maw={280}
      interactive
      transitionProps={{ duration: 0 }}
      disabled={detailOpened}
      opened={tapOpened ? true : undefined}
      // A plain action names itself on touch too; one that opens a detail leaves the tap to the
      // `Popover`, so the two layers never open on the same press.
      events={{ hover: true, focus: true, touch: !popover }}
    >
      {button}
    </Tooltip>
  );

  if (!popover) {
    return labelled;
  }

  return (
    <Popover
      opened={detailOpened}
      onChange={detail.set}
      position="bottom-end"
      withArrow
      shadow="md"
      width={280}
      // The panel is read-only and small: it appears at once, so the click answers immediately and
      // the layer is never present-but-invisible while a fade runs (ui-checklist E6, C6).
      transitionProps={{ duration: 0 }}
      // The trigger keeps its own role and name; the dropdown is a read-only panel, not a dialog.
      withRoles={false}
    >
      <Popover.Target>{labelled}</Popover.Target>
      <Popover.Dropdown data-testid={popover.dropdownTestId}>{popover.content}</Popover.Dropdown>
    </Popover>
  );
});

IconAction.displayName = 'IconAction';
IconAction.classes = classes;
