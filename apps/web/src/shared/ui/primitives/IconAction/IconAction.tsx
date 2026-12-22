import { useRef, type ReactNode } from 'react';
import {
  ActionIcon,
  Popover,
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
  /** Whether the layer this action toggles is open, for a layer it does not own. */
  'aria-expanded'?: boolean;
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
const defaultProps = {
  variant: 'subtle',
  mih: { base: 44, sm: 'auto' },
  miw: { base: 44, sm: 'auto' },
} satisfies Partial<IconActionProps>;

/**
 * One icon-only action (`RULE-hover-feedback`, `RULE-layers`, `RULE-mantine-full`, D1).
 *
 * Built as a Mantine `factory` component (`useProps` + `useStyles`). Keeps `label` as `aria-label`
 * and never opens a hover or focus tooltip (D1). When `popover` is passed, click/tap opens a
 * controlled `Popover` and `Escape` closes it and returns focus to the trigger.
 */
export const IconAction = factory<IconActionFactory>((_props) => {
  const props = useProps('IconAction', defaultProps, _props);
  const {
    label,
    tip: _tip,
    tipPosition: _tipPosition,
    explainOnTap: _explainOnTap,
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
    'aria-expanded': expanded,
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
  const triggerRef = useRef<HTMLButtonElement>(null);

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

  const button = (
    <ActionIcon
      {...getStyles('root')}
      {...actionProps}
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
      aria-expanded={popover ? detailOpened : expanded}
      onClick={(event) => {
        if (popover) {
          detail.toggle();
          return;
        }
        onClick?.(event);
      }}
    >
      {children}
    </ActionIcon>
  );

  if (!popover) {
    return button;
  }

  return (
    <Popover
      opened={detailOpened}
      onChange={detail.set}
      position="bottom-end"
      withArrow
      shadow="md"
      width={280}
      transitionProps={{ duration: 0 }}
      withRoles={false}
    >
      <Popover.Target>{button}</Popover.Target>
      <Popover.Dropdown data-testid={popover.dropdownTestId}>{popover.content}</Popover.Dropdown>
    </Popover>
  );
});

IconAction.displayName = 'IconAction';
IconAction.classes = classes;
