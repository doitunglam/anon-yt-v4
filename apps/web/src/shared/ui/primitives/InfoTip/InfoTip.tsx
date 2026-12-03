import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Popover,
  Text,
  Tooltip,
  factory,
  useProps,
  useStyles,
  type ActionIconProps,
  type Factory,
  type StylesApiProps,
} from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { TID } from '../../lib/test-ids';
import classes from './InfoTip.module.css';

/** The selectors a caller may target with `classNames` / `styles`. */
export type InfoTipStylesNames = 'root';

export interface InfoTipProps
  extends
    Omit<
      ActionIconProps,
      'children' | 'aria-label' | 'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes'
    >,
    StylesApiProps<InfoTipFactory> {
  /** What the explanation is about, without the `About ` prefix (`Sponsor policy`, `these fields`). */
  subject: string;
  /** The explanation shown in the `Tooltip` on hover/focus and the `Popover` on click/tap. */
  description: ReactNode;
  /** Mantine action-icon variant. @default 'subtle' */
  variant?: ActionIconProps['variant'];
  /** The trigger's own click handler; the popover still opens on the same press. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}

export type InfoTipFactory = Factory<{
  props: InfoTipProps;
  ref: HTMLButtonElement;
  stylesNames: InfoTipStylesNames;
}>;

const defaultProps = {
  variant: 'subtle',
  color: 'gray',
  mih: { base: 44, sm: 22 },
  miw: { base: 44, sm: 22 },
} satisfies Partial<InfoTipProps>;

/**
 * The `(i)` explanation trigger (`RULE-explain` rung 4, `RULE-layers`, docs/ui-guide.md §12.5).
 *
 * Beside a section title, a column header or a profile field label it explains what that thing
 * means: a `Tooltip` opens on hover and keyboard focus after the standard 350ms, and a `Popover`
 * opens on click/tap so the same words are reachable without a hover (`TID.infoTipPopover`).
 * `Escape` closes the popover from wherever focus is and returns focus to this trigger; while it is
 * open the tooltip steps aside so the two layers never stack.
 *
 * The accessible name is `About <subject>`, which is how a test and a screen reader find it; the
 * control is a 22px circle on desktop and takes the 44px touch floor below `sm`.
 */
export const InfoTip = factory<InfoTipFactory>((_props) => {
  const props = useProps('InfoTip', defaultProps, _props);
  const {
    subject,
    description,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    variant,
    ref,
    onClick,
    ...actionProps
  } = props;

  const getStyles = useStyles<InfoTipFactory>({
    name: 'InfoTip',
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

  const [opened, setOpened] = useState(false);
  const openedRef = useRef(opened);
  openedRef.current = opened;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const label = `About ${subject}`;

  // The popover leaves focus on its trigger, so `Escape` is dismissed here in the capture phase
  // before reaching an enclosing `Modal` (`ui-checklist` E1): when open, `Escape` closes only this
  // popover and returns focus to the trigger; when closed, `Escape` falls through to the `Modal`.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !openedRef.current) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setOpened(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  const trigger = (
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
      aria-haspopup="dialog"
      aria-expanded={opened ? 'true' : undefined}
      data-mantine-stop-propagation={opened ? 'true' : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          setOpened((current) => !current);
        }
      }}
    >
      <IconInfoCircle size={16} stroke={1.75} />
    </ActionIcon>
  );

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      withArrow
      shadow="md"
      width={280}
      transitionProps={{ duration: 0 }}
      withRoles={false}
    >
      <Popover.Target>
        <Tooltip
          label={description}
          position="top"
          withArrow
          openDelay={350}
          multiline
          maw={280}
          interactive
          transitionProps={{ duration: 0 }}
          disabled={opened}
          events={{ hover: true, focus: true, touch: false }}
        >
          {trigger}
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown
        data-testid={TID.infoTipPopover}
        data-mantine-stop-propagation={opened ? 'true' : undefined}
      >
        <Text size="sm">{description}</Text>
      </Popover.Dropdown>
    </Popover>
  );
});

InfoTip.displayName = 'InfoTip';
InfoTip.classes = classes;
