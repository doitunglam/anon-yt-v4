import type { ReactNode } from 'react';
import { Group, Modal, type MantineSize } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { IconAction } from './IconAction';
import { ToastSlot } from './ToastSlot';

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
 * region stays in its usual top-right corner.
 */
export function EditorModal({
  opened,
  onClose,
  title,
  closeLabel,
  fullScreen,
  size = 'xl',
  children,
}: EditorModalProps): ReactNode {
  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      fullScreen={fullScreen}
      size={size}
      centered
      closeOnEscape
      // The overlay appears at once: a fade would leave a present-but-invisible dialog for its
      // duration, and a keyboard user's `Escape` or `Tab` must meet the dialog the moment it opens.
      transitionProps={{ duration: 0 }}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header>
          <Group justify="space-between" align="center" wrap="nowrap" gap="sm" w="100%">
            <Modal.Title>{title}</Modal.Title>
            <IconAction label={closeLabel} variant="subtle" color="gray" onClick={onClose}>
              <IconX size={18} />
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
