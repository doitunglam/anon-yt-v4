import type { KeyboardEvent } from 'react';
import { Badge, Group, Menu, Paper, Stack, Text } from '@mantine/core';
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
 * The whole row is the `@hello-pangea/dnd` draggable, and its `IconAction` handle carries the
 * library's drag-handle attributes so pointer, touch and keyboard lifting all start from the same
 * visible control (`IconGripVertical`, `UI.dragOutputHandle`). The row `Menu`
 * (`UI.outputActionsMenu`) is the non-drag alternative WCAG 2.5.7 asks for: `Move up` / `Move down`
 * reorder without a pointer. Details and Remove keep their `IconAction`s (`REQ-channel-027`).
 */
export function OutputRow({
  output,
  dragProvided,
  dragSnapshot,
  keyboardDragging,
  busy,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onToggleApprover,
  onRemove,
  onHandleKeyDown,
}: OutputRowProps) {
  const handleProps = dragProvided.dragHandleProps;
  const lifted = dragSnapshot.isDragging || keyboardDragging;
  // `IconAction` only types its own button props; the library's drag-handle attributes (data
  // attributes, tabIndex, role, onDragStart) are spread through to its `ActionIcon` unchanged.
  // The library's keyboard sensor listens on `window` in the capture phase, so in a browser it
  // claims Space before this handler runs and leaves the event `defaultPrevented`; the handler is
  // the fallback for environments where the sensor cannot lift the row (jsdom has no layout).
  const dragHandleButtonProps = {
    ...(handleProps ?? {}),
    onKeyDown: onHandleKeyDown,
  } as unknown as Partial<IconActionProps>;

  return (
    <Paper
      ref={dragProvided.innerRef}
      {...dragProvided.draggableProps}
      withBorder
      p="xs"
      radius="sm"
      data-testid={TID.outputItem}
      data-dragging={lifted ? 'true' : undefined}
      className={rowStyles.row}
    >
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Group gap="xs" align="center" wrap="wrap" miw={0}>
          <IconAction
            label={UI.dragOutputHandle(output.name).name}
            variant="default"
            color="gray"
            disabled={busy}
            {...dragHandleButtonProps}
          >
            <IconGripVertical size={16} />
          </IconAction>
          <Text fw={500} className={styles.wrapAnywhere} data-testid={TID.outputItemName}>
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
        </Group>

        <Group gap={4} wrap="nowrap">
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <IconAction
                label={UI.outputActionsMenu(output.name).name}
                variant="default"
                color="gray"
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
            disabled={busy}
            onClick={onRemove}
          >
            <IconTrash size={16} />
          </IconAction>
        </Group>
      </Group>
    </Paper>
  );
}
