import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Box, Group, Paper, Text } from '@mantine/core';
import type { DraggableProvided, DraggableStateSnapshot } from '@hello-pangea/dnd';
import {
  IconBox,
  IconDeviceMobile,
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
import { ActorChip, FadeClamp } from '../../../../shared/ui';
import { CategoryText } from '../../../../shared/ui';
import { IconAction, type IconActionProps } from '../../../../shared/ui';
import { TID, UI } from '../../../../shared/ui';
import rowStyles from './outputPlan.module.css';

export interface OutputRowProps {
  output: OutputType;
  kindLabel: string;
  dragProvided: DraggableProvided;
  dragSnapshot: DraggableStateSnapshot;
  keyboardDragging: boolean;
  focusRestoreSeq: number;
  busy: boolean;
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
  kindLabel,
  dragProvided,
  dragSnapshot,
  keyboardDragging,
  focusRestoreSeq,
  busy,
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
  const showKindText = kindLabel !== output.name;
  const actor = output.approver === 'owner' ? 'you' : 'agent';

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

      <FadeClamp label={output.name} lines={1} data-testid={TID.outputItemName}>
        <Text component="span" fw={600}>
          {output.name}
        </Text>
      </FadeClamp>

      <Box className={rowStyles.kindCell}>
        {showKindText ? (
          <CategoryText icon={KindIcon} classNames={{ icon: rowStyles.hiddenCategoryIcon }}>
            {kindLabel}
          </CategoryText>
        ) : null}
      </Box>

      <Box className={rowStyles.actorCell}>
        <ActorChip
          component="button"
          type="button"
          actor={actor}
          classNames={{ root: rowStyles.actorChip, label: rowStyles.actorChipLabel }}
          disabled={busy}
          onClick={onToggleApprover}
        />
      </Box>

      <Box className={rowStyles.menuCell}>
        {/* Two row actions: shown as icons, no menu. Reorder is drag only (handle + Space/arrows).
            The group is gap-free so its two 44px thumb targets fit the action track exactly: any
            extra gap would overflow the track and cover the name cell's expand control below sm. */}
        <Group gap={0} wrap="nowrap">
          {onEditBrief ? (
            <IconAction
              label={UI.editOutputBriefButton(output.name).name}
              variant="subtle"
              color="gray"
              size="sm"
              mih={{ base: 44, sm: 24 }}
              miw={{ base: 44, sm: 24 }}
              disabled={busy}
              onClick={onEditBrief}
            >
              <IconPencil size={16} stroke={1.75} />
            </IconAction>
          ) : null}
          <IconAction
            label={UI.removeOutputButton(output.name).name}
            variant="subtle"
            color="gray"
            size="sm"
            mih={{ base: 44, sm: 24 }}
            miw={{ base: 44, sm: 24 }}
            disabled={busy}
            onClick={onRemove}
          >
            <IconTrash size={16} stroke={1.75} />
          </IconAction>
        </Group>
      </Box>
    </Paper>
  );
}
