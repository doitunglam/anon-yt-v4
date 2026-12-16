import type { ReactNode } from 'react';
import { Group, Modal, useMantineTheme, type GroupProps, type MantineSize } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { XIcon } from '@phosphor-icons/react';
import { IconAction } from '../../primitives/IconAction';
import { ToastSlot } from '../../feedback/ToastSlot';
import { TID } from '../../lib/test-ids';
import classes from './EditorModal.module.css';

export interface EditorModalProps {
  opened: boolean;
  onClose: () => void;
  /** The dialog's accessible name (its `Modal.Title`). */
  title: string;
  /** The accessible name of the close control; its tooltip carries the same words. */
  closeLabel: string;
  /** Full screen below `sm` (RULE-responsive, ui-checklist B6). */
  fullScreen?: boolean;
  size?: MantineSize;
  /**
   * Return focus to the opening control on close (default). An editor whose action hands focus to
   * the resulting work turns it off for that close, so the two focus moves never race.
   */
  returnFocus?: boolean;
  children: ReactNode;
}

/**
 * The one editor-dialog frame of the app (docs/ui-guide.md §4 "Detail / editor overlay",
 * `RULE-edit-in-modal`, `RULE-layers`).
 *
 * Every editor `Modal` — `Edit channel`, `Add output`, `Custom fields` — is this same dialog: a
 * labelled header with one named close control, a reserved status band directly under the header,
 * and a body that holds the form. One frame means the dialog never drifts: the close control is
 * always the shared `IconAction` (so it names itself on hover, on focus and to assistive
 * technology), `Escape` and the dirty-draft confirmation stay on the same handler, and the modal is
 * full screen below `sm`.
 *
 * The band (`ToastSlot`) is the body's first row, directly under the sticky header, and it is where
 * a toast raised from inside the dialog renders (REQ-channel-015, ui-checklist C4). The band holds
 * the region's own layout space, so the form below it is pushed down and a toast can never cover the
 * header's close control on a phone or a field on a desktop. With no editor modal open the toast
 * region stays in its usual bottom-right corner.
 */
export function EditorModal({
  opened,
  onClose,
  title,
  closeLabel,
  fullScreen,
  size = 'xl',
  returnFocus = true,
  children,
}: EditorModalProps): ReactNode {
  const theme = useMantineTheme();
  const mobile = useMediaQuery(`(max-width: calc(${theme.breakpoints.sm} - 0.01em))`);
  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      fullScreen={fullScreen ?? mobile}
      size={size}
      centered
      closeOnEscape
      returnFocus={returnFocus}
      radius={(fullScreen ?? mobile) ? 0 : 'lg'}
      // The overlay appears at once: a fade would leave a present-but-invisible dialog for its
      // duration, and a keyboard user's `Escape` or `Tab` must meet the dialog the moment it opens.
      transitionProps={{ duration: 0 }}
    >
      <Modal.Overlay />
      <Modal.Content
        radius={(fullScreen ?? mobile) ? 0 : 'lg'}
        data-testid={TID.modalViewportRoot}
      >
        <Modal.Header>
          <Group justify="space-between" align="center" wrap="nowrap" gap="sm" w="100%">
            <Modal.Title>{title}</Modal.Title>
            <IconAction label={closeLabel} variant="subtle" color="gray" onClick={onClose}>
              <XIcon size={18} />
            </IconAction>
          </Group>
        </Modal.Header>
        <Modal.Body>
          <ToastSlot />
          {children}
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}

/**
 * The editor modal's action row: dirty count and Cancel / Save. Below `sm` (full-screen modal) it
 * sticks to the bottom of the screen while the form scrolls, with the safe-area inset under it.
 */
export function EditorModalFooter({ className, ...props }: GroupProps): ReactNode {
  return (
    <Group
      justify="space-between"
      align="center"
      wrap="wrap"
      gap="sm"
      {...props}
      className={className ? `${classes.footer} ${className}` : classes.footer}
    />
  );
}
