import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Badge, Flex, Group, Menu, Paper, Stack, Text } from '@mantine/core';
import type { DraggableProvided, DraggableStateSnapshot } from '@hello-pangea/dnd';
import {
  IconArrowDown,
  IconArrowUp,
  IconDotsVertical,
  IconGripVertical,
  IconInfoCircle,
  IconTrash,
} from '@tabler/icons-react';
import type { OutputType } from '@aio/contract';
import { BadgeButton } from '../../shared/ui/BadgeButton';
import { IconAction, type IconActionProps } from '../../shared/ui/IconAction';
import { TID, UI } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import rowStyles from './outputPlan.module.css';
import { plural } from './channelDetailLabels';

export interface OutputRowProps {
  output: OutputType;
  dragProvided: DraggableProvided;
  dragSnapshot: DraggableStateSnapshot;
  keyboardDragging: boolean;
  focusRestoreSeq: number;
  busy: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleApprover: () => void;
  onRemove: () => void;
  onHandleKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

/** The structured detail of one output type, shown one layer down in its `Popover`. */
function OutputDetails({ output }: { output: OutputType }) {
  return (
    <Stack gap={4}>
      <Text size="sm">{output.brief.length > 0 ? output.brief : 'No brief'}</Text>
      <Text size="xs" c="dimmed">
        {plural(output.checklist.length, 'checklist item')}
      </Text>
    </Stack>
  );
}

/**
 * One output item of the Review Map (`REQ-channel-030` M2).
 *
 * The whole row is the `@hello-pangea/dnd` draggable (pointer/touch drag only, with
 * `disableInteractiveElementBlocking` so the `<button>` handle initiates drags), while its
 * `IconAction` handle (`IconGripVertical`, `UI.dragOutputHandle`) also runs the keyboard reorder
 * handler (`Space`/`Enter` lift, `ArrowUp`/`ArrowDown` move, `Space`/`Enter` drop, `Escape`
 * cancel). The row `Menu` (`UI.outputActionsMenu`) provides the non-drag `Move up` / `Move down`
 * alternative (WCAG 2.5.7). Details and Remove keep their `IconAction`s (`REQ-channel-027`).
 */
export function OutputRow({
  output,
  dragProvided,
  dragSnapshot,
  keyboardDragging,
  focusRestoreSeq,
  busy,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onToggleApprover,
  onRemove,
  onHandleKeyDown,
}: OutputRowProps) {
  const handleRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusSeqRef = useRef(0);

  // Moving a row across the list causes React to call `insertBefore`, which blurs the active
  // element in Chromium; restore focus to the drag handle synchronously after keyboard moves.
  useLayoutEffect(() => {
    if (focusRestoreSeq <= lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusRestoreSeq;
    if (handleRef.current && document.activeElement !== handleRef.current) {
      handleRef.current.focus({ preventScroll: true });
    }
  }, [focusRestoreSeq]);

  const handleProps = dragProvided.dragHandleProps;
  const lifted = dragSnapshot.isDragging || keyboardDragging;
  // `@hello-pangea/dnd` drag-handle attributes (`data-rfd-drag-handle-*`, `tabIndex`, `role`,
  // `onDragStart`) are spread onto `IconAction`'s underlying `ActionIcon` alongside our keyboard
  // handler.
  const dragHandleButtonProps = {
    ...(handleProps ?? {}),
    onKeyDown: onHandleKeyDown,
  } as unknown as Partial<IconActionProps>;

  return (
    <Paper
      ref={dragProvided.innerRef}
      {...dragProvided.draggableProps}
      withBorder
      px="xs"
      py={{ base: 'xs', sm: 3 }}
      radius="sm"
      data-testid={TID.outputItem}
      role="listitem"
      data-dragging={lifted ? 'true' : undefined}
      className={rowStyles.row}
    >
      <Flex justify="space-between" align="center" wrap={{ base: 'wrap', sm: 'nowrap' }} gap="xs">
        <Flex gap="xs" align="center" wrap={{ base: 'wrap', sm: 'nowrap' }} miw={0}>
          <IconAction
            ref={handleRef}
            label={UI.dragOutputHandle(output.name).name}
            variant="default"
            color="gray"
            size="sm"
            mih={{ base: 44, sm: 24 }}
            miw={{ base: 44, sm: 24 }}
            disabled={busy}
            {...dragHandleButtonProps}
          >
            <IconGripVertical size={16} />
          </IconAction>
          <Text
            fw={500}
            size="sm"
            miw={0}
            className={styles.wrapAnywhere}
            data-testid={TID.outputItemName}
          >
            {output.name}
          </Text>
          <Badge variant="light" color="gray" radius="sm" tt="none">
            {output.kind}
          </Badge>
          <BadgeButton
            variant={output.approver === 'owner' ? 'light' : 'default'}
            color={output.approver === 'owner' ? 'yellow' : 'gray'}
            data-testid={TID.outputApproverButton}
            disabled={busy}
            onClick={onToggleApprover}
          >
            {output.approver === 'owner' ? 'You' : 'Agent'}
          </BadgeButton>
        </Flex>

        <Group gap={4} wrap="nowrap">
          <Menu
            position="bottom-end"
            withinPortal
            closeDelay={0}
            transitionProps={{ exitDuration: 0 }}
          >
            <Menu.Target>
              <IconAction
                label={UI.outputActionsMenu(output.name).name}
                variant="default"
                color="gray"
                size="sm"
                mih={{ base: 44, sm: 24 }}
                miw={{ base: 44, sm: 24 }}
                disabled={busy}
              >
                <IconDotsVertical size={16} />
              </IconAction>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconArrowUp size={16} />}
                disabled={busy || !canMoveUp}
                onClick={onMoveUp}
              >
                {UI.moveUpMenuItem.name}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconArrowDown size={16} />}
                disabled={busy || !canMoveDown}
                onClick={onMoveDown}
              >
                {UI.moveDownMenuItem.name}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>

          <IconAction
            label={UI.outputDetailsButton(output.name).name}
            variant="default"
            color="gray"
            size="sm"
            mih={{ base: 44, sm: 24 }}
            miw={{ base: 44, sm: 24 }}
            popover={{
              content: <OutputDetails output={output} />,
              dropdownTestId: TID.outputDetailsPopover,
            }}
          >
            <IconInfoCircle size={16} />
          </IconAction>

          <IconAction
            label={UI.removeOutputButton(output.name).name}
            variant="default"
            color="red"
            size="sm"
            mih={{ base: 44, sm: 24 }}
            miw={{ base: 44, sm: 24 }}
            disabled={busy}
            onClick={onRemove}
          >
            <IconTrash size={16} />
          </IconAction>
        </Group>
      </Flex>
    </Paper>
  );
}
