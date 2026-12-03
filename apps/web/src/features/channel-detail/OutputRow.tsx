import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Box, Menu, Paper, Text, Tooltip } from '@mantine/core';
import type { DraggableProvided, DraggableStateSnapshot } from '@hello-pangea/dnd';
import {
  IconArrowDown,
  IconArrowUp,
  IconBox,
  IconDeviceMobile,
  IconDots,
  IconFile,
  IconFileSearch,
  IconFileText,
  IconForms,
  IconGripVertical,
  IconList,
  IconMicrophone,
  IconMovie,
  IconPaperclip,
  IconPencil,
  IconPhoto,
  IconRoute,
  IconScissors,
  IconTrash,
  type TablerIcon,
} from '@tabler/icons-react';
import type { OutputKindId, OutputType } from '@aio/contract';
import { ActorChip } from '../../shared/ui/ActorChip';
import { CategoryText } from '../../shared/ui/CategoryText';
import { IconAction, type IconActionProps } from '../../shared/ui/IconAction';
import { TID, UI } from '../../shared/ui/test-ids';
import { OUTPUT_KIND_LABELS } from './channelDetailLabels';
import rowStyles from './outputPlan.module.css';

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
  onEditBrief?: () => void;
  onRemove: () => void;
  onHandleKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

const KIND_ICONS: Record<OutputKindId, TablerIcon> = {
  'series-plan': IconList,
  'fact-sheet': IconFileSearch,
  clippings: IconPaperclip,
  script: IconFileText,
  'voice-over': IconMicrophone,
  'shot-list': IconList,
  moves: IconRoute,
  'cut-renders': IconScissors,
  video: IconMovie,
  package: IconBox,
  thumbnail: IconPhoto,
  shorts: IconDeviceMobile,
  document: IconFile,
  fields: IconForms,
};

const TOOLTIP_EVENTS = { hover: true, focus: true, touch: true } as const;

/**
 * One output item of `Production plan` (`REQ-channel-030` M2, `RULE-align`, `RULE-token-forms`).
 *
 * Rows share one CSS grid column template (`grip · kindIcon · name · kindText · ActorChip · ⋯ Menu`)
 * so every column aligns down the card. The template follows the rows' own width (a container
 * query, so a narrow card beside the navbar counts as narrow): narrow rows stay on one line with the
 * kind text hidden and the `ActorChip` showing its avatar only (its label stays in the accessible
 * name, its tooltip and its 44px target below `sm` are kept). Kind text is hidden when equal to the output name while
 * keeping its column track. Only two icon-only buttons sit in a row (`dragHandle` and `⋯ Menu`);
 * brief editing, non-drag moves, and removal live inside the single row `Menu`.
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
  onEditBrief,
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
  const dragHandleButtonProps = {
    ...(handleProps ?? {}),
    onKeyDown: onHandleKeyDown,
  } as unknown as Partial<IconActionProps>;

  const KindIcon = KIND_ICONS[output.kind];
  const kindLabel = OUTPUT_KIND_LABELS[output.kind];
  const showKindText = kindLabel !== output.name;
  const actor = output.approver === 'owner' ? 'you' : 'agent';
  const actorTip =
    actor === 'you'
      ? 'You sign off on this output. Click to let an agent sign off instead.'
      : 'An agent signs off on this output. Click to sign off yourself.';

  return (
    <Paper
      ref={dragProvided.innerRef}
      {...dragProvided.draggableProps}
      withBorder={false}
      radius="sm"
      data-testid={TID.outputItem}
      role="listitem"
      data-dragging={lifted ? 'true' : undefined}
      className={rowStyles.row}
    >
      <IconAction
        ref={handleRef}
        label={UI.dragOutputHandle(output.name).name}
        tip="Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work."
        explainOnTap
        variant="subtle"
        color="gray"
        size="sm"
        mih={{ base: 44, sm: 24 }}
        miw={{ base: 44, sm: 24 }}
        className={rowStyles.gripHandle}
        disabled={busy}
        {...dragHandleButtonProps}
      >
        <IconGripVertical size={16} stroke={1.75} />
      </IconAction>

      <Box className={rowStyles.kindIcon} aria-hidden="true">
        <KindIcon size={16} stroke={1.75} />
      </Box>

      <Text
        fw={600}
        size="sm"
        miw={0}
        truncate="end"
        title={output.name}
        data-testid={TID.outputItemName}
      >
        {output.name}
      </Text>

      <Box className={rowStyles.kindCell}>
        {showKindText ? (
          <CategoryText
            icon={KindIcon}
            classNames={{ icon: rowStyles.hiddenCategoryIcon }}
            title={kindLabel}
          >
            {kindLabel}
          </CategoryText>
        ) : null}
      </Box>

      <Box className={rowStyles.actorCell}>
        <Tooltip
          label={actorTip}
          position="top"
          withArrow
          openDelay={350}
          multiline
          maw={280}
          interactive
          transitionProps={{ duration: 0 }}
          events={TOOLTIP_EVENTS}
        >
          <ActorChip
            component="button"
            type="button"
            actor={actor}
            classNames={{ root: rowStyles.actorChip, label: rowStyles.actorChipLabel }}
            disabled={busy}
            onClick={onToggleApprover}
          />
        </Tooltip>
      </Box>

      <Box className={rowStyles.menuCell}>
        <Menu
          position="bottom-end"
          withinPortal
          closeDelay={0}
          transitionProps={{ exitDuration: 0 }}
        >
          <Menu.Target>
            <IconAction
              label={UI.outputActionsMenu(output.name).name}
              tip="Edit brief and checks, reorder, or remove from plan."
              variant="subtle"
              color="gray"
              size="sm"
              mih={{ base: 44, sm: 24 }}
              miw={{ base: 44, sm: 24 }}
              disabled={busy}
            >
              <IconDots size={16} stroke={1.75} />
            </IconAction>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<IconPencil size={16} stroke={1.75} />}
              disabled={busy}
              onClick={onEditBrief}
            >
              {UI.editOutputBriefMenuItem.name}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconArrowUp size={16} stroke={1.75} />}
              rightSection={
                <Text component="span" size="xs" c="dimmed" aria-hidden="true">
                  produced earlier
                </Text>
              }
              disabled={busy || !canMoveUp}
              onClick={onMoveUp}
            >
              {UI.moveUpMenuItem.name}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconArrowDown size={16} stroke={1.75} />}
              rightSection={
                <Text component="span" size="xs" c="dimmed" aria-hidden="true">
                  produced later
                </Text>
              }
              disabled={busy || !canMoveDown}
              onClick={onMoveDown}
            >
              {UI.moveDownMenuItem.name}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              leftSection={<IconTrash size={16} stroke={1.75} />}
              color="red"
              disabled={busy}
              onClick={onRemove}
            >
              {UI.removeOutputMenuItem.name}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Box>
    </Paper>
  );
}
