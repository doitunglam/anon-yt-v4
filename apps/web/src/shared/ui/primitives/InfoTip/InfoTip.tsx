import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Drawer,
  Popover,
  Text,
  useMantineTheme,
  factory,
  useProps,
  useStyles,
  type ActionIconProps,
  type Factory,
  type StylesApiProps,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { drawerMotion } from '../../overlays/drawerMotion';
import { drawerShell, leavingPanelProps } from '../../overlays/drawerShell';
import { InfoIcon, XIcon } from '@phosphor-icons/react';
import { TID, UI } from '../../lib/test-ids';
import classes from './InfoTip.module.css';

/** The selectors a caller may target with `classNames` / `styles`. */
export type InfoTipStylesNames = 'root';
export type InfoTipMode = 'popover' | 'drawer';

export interface InfoTipProps
  extends
    Omit<
      ActionIconProps,
      'children' | 'aria-label' | 'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes'
    >,
    StylesApiProps<InfoTipFactory> {
  /** What the explanation is about, without the `About ` prefix (`Sponsor policy`, `these fields`). */
  subject: string;
  /** The explanation shown in the `Popover` (short) or `Drawer` (long) on click/tap/Enter. */
  description: ReactNode;
  /** Short explanations open in a `Popover`; longer explanations open in a `Drawer` (D1/D7). @default 'popover' */
  mode?: InfoTipMode;
  /** Optional custom heading for `mode="drawer"`. @default `About ${subject}` */
  drawerTitle?: string;
  /** Mantine action-icon variant. @default 'subtle' */
  variant?: ActionIconProps['variant'];
  /** The trigger's own click handler; the layer still opens on the same press. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /**
   * `data-testid` of the popover, when the explanation is a registry layer of its own (a status
   * detail is `TID.statusRefusalPopover`). @default TID.infoTipPopover
   */
  dropdownTestId?: string;
}

export type InfoTipFactory = Factory<{
  props: InfoTipProps;
  ref: HTMLButtonElement;
  stylesNames: InfoTipStylesNames;
}>;

const defaultProps = {
  mode: 'popover',
  variant: 'subtle',
  color: 'gray',
  mih: { base: 44, sm: 22 },
  miw: { base: 44, sm: 22 },
} satisfies Partial<InfoTipProps>;

/**
 * The `(i)` explanation trigger (`RULE-explain`, `RULE-layers`, D1/D7).
 *
 * Opens ONLY on deliberate activation (click/tap/Enter), never on hover or focus.
 * Short explanations (`mode="popover"`) open a `Popover` (`TID.infoTipPopover`); longer
 * explanations (`mode="drawer"`) open a Mantine `Drawer`.
 */
export const InfoTip = factory<InfoTipFactory>((_props) => {
  const props = useProps('InfoTip', defaultProps, _props);
  const {
    subject,
    description,
    mode,
    drawerTitle,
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
    dropdownTestId,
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

  const theme = useMantineTheme();
  const mobile = useMediaQuery(`(max-width: calc(${theme.breakpoints.sm} - 0.01em))`);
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
      <InfoIcon size={16} />
    </ActionIcon>
  );

  const closeLayer = () => {
    setOpened(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  if (mode === 'drawer') {
    return (
      <>
        {trigger}
        <Drawer.Root
          opened={opened}
          onClose={closeLayer}
          position={mobile ? 'bottom' : 'right'}
          transitionProps={mobile ? drawerMotion.bottom : drawerMotion.right}
          size={mobile ? 'auto' : 'md'}
          classNames={{ content: drawerShell.content, body: drawerShell.body }}
        >
          <Drawer.Overlay fixed data-testid={TID.drawerOverlay} />
          <Drawer.Content {...leavingPanelProps(opened)}>
            <Drawer.Header>
              <Drawer.Title>{drawerTitle ?? label}</Drawer.Title>
              <Drawer.CloseButton
                aria-label={UI.closeExplanationButton.name}
                icon={<XIcon size={18} />}
                mih={{ base: 44, sm: 28 }}
                miw={{ base: 44, sm: 28 }}
              />
            </Drawer.Header>
            {/* Focusable, so a long explanation scrolls by keyboard. */}
            <Drawer.Body tabIndex={0}>
              {typeof description === 'string' ? <Text size="sm">{description}</Text> : description}
            </Drawer.Body>
          </Drawer.Content>
        </Drawer.Root>
      </>
    );
  }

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
      <Popover.Target>{trigger}</Popover.Target>
      <Popover.Dropdown
        data-testid={dropdownTestId ?? TID.infoTipPopover}
        data-mantine-stop-propagation={opened ? 'true' : undefined}
      >
        {typeof description === 'string' ? <Text size="sm">{description}</Text> : description}
      </Popover.Dropdown>
    </Popover>
  );
});

InfoTip.displayName = 'InfoTip';
InfoTip.classes = classes;
