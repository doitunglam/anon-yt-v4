import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Drawer, Group, useMantineTheme, type GroupProps, type MantineSize } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { XIcon } from '@phosphor-icons/react';
import { IconAction } from '../../primitives/IconAction';
import { ToastSlot } from '../../feedback/ToastSlot';
import { TID } from '../../lib/test-ids';
import { drawerMotion } from '../drawerMotion';
import { drawerShell, leavingPanelProps } from '../drawerShell';
import classes from './EditorModal.module.css';

export interface EditorModalProps {
  opened: boolean;
  onClose: () => void;
  /** The dialog's accessible name (its `Modal.Title`). */
  title: string;
  /** The accessible name of the close control; its tooltip carries the same words. */
  closeLabel: string;
  size?: MantineSize;
  /**
   * Return focus to the opening control on close (default). An editor whose action hands focus to
   * the resulting work turns it off for that close, so the two focus moves never race.
   */
  returnFocus?: boolean;
  children: ReactNode;
}

/** Shared editor drawer with a labelled header, toast host and action footer. */
export function EditorModal({
  opened,
  onClose,
  title,
  closeLabel,
  size = 'xl',
  returnFocus = true,
  children,
}: EditorModalProps): ReactNode {
  const [entered, setEntered] = useState(opened);
  useEffect(() => {
    if (!opened) setEntered(false);
  }, [opened]);
  const content = useRef<HTMLDivElement>(null);
  // Mantine ends the entrance on a timer, which can beat the CSS slide by a frame; the toast region
  // moves in only once the panel has no transform left.
  const settle = () => {
    const slides = content.current?.getAnimations?.() ?? [];
    void Promise.all(slides.map((slide) => slide.finished)).then(
      () => setEntered(true),
      // A close cancels the slide: the region stays on the page.
      () => undefined,
    );
  };
  const theme = useMantineTheme();
  const mobile = useMediaQuery(`(max-width: calc(${theme.breakpoints.sm} - 0.01em))`);
  return (
    <Drawer.Root
      opened={opened}
      onClose={onClose}
      position={mobile ? 'bottom' : 'right'}
      size={mobile ? 'auto' : size}
      closeOnEscape
      returnFocus={returnFocus}
      transitionProps={mobile ? drawerMotion.bottom : drawerMotion.right}
      onEnterTransitionEnd={settle}
      classNames={{ content: `${drawerShell.content} ${classes.content}` }}
    >
      <Drawer.Overlay data-testid={TID.drawerOverlay} />
      <Drawer.Content
        ref={content}
        data-testid={TID.modalViewportRoot}
        {...leavingPanelProps(opened)}
      >
        <Drawer.Header>
          <Group justify="space-between" align="center" wrap="nowrap" gap="sm" w="100%">
            <Drawer.Title>{title}</Drawer.Title>
            <IconAction label={closeLabel} variant="subtle" color="gray" onClick={onClose}>
              <XIcon size={18} />
            </IconAction>
          </Group>
        </Drawer.Header>
        <ToastSlot enabled={opened && entered} />
        <Drawer.Body className={`${drawerShell.body} ${classes.body}`}>{children}</Drawer.Body>
      </Drawer.Content>
    </Drawer.Root>
  );
}

/**
 * The editor drawer's action row stays visible while its form scrolls.
 */
export function EditorModalFooter({ className, ...props }: GroupProps): ReactNode {
  return (
    <Group
      justify="space-between"
      align="center"
      wrap="wrap"
      gap="sm"
      data-editor-footer=""
      {...props}
      className={className ? `${classes.footer} ${className}` : classes.footer}
    />
  );
}
