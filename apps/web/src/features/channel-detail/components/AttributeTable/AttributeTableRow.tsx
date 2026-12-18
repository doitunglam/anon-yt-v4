import { memo, type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { Draggable } from '@hello-pangea/dnd';
import {
  Box,
  Button,
  Code,
  Group,
  Input,
  NativeSelect,
  Select,
  SimpleGrid,
  Text,
} from '@mantine/core';
import { CopyIcon, DotsSixVerticalIcon, TrashIcon } from '@phosphor-icons/react';
import type { FieldFilledBy, FieldKind, FieldLevel } from '@aio/contract';
import { ActorAvatar, renderFilledByOption } from './AttributeActorOption';
import { IconAction, TID, UI } from '../../../../shared/ui';
import {
  attributeRowState,
  type AttributeRowDraft,
  type AttributeTableProps,
} from '../../model/attributeTableModel';
import { TOUCH, TOUCH_INPUT } from '../../model/touch';
import classes from './AttributeTable.module.css';
import {
  AttributeDescriptionCell,
  AttributeNameCell,
  AttributeValueCell,
} from './AttributeTableCells';
import { onGripKeyDown } from './gripKeyboard';

const KIND_OPTIONS = [
  { value: 'text', label: 'Short text' },
  { value: 'lines', label: 'List, one item per line' },
];

const ASKED_WHEN_OPTIONS = [
  { value: 'series', label: 'Series' },
  { value: 'episode', label: 'Episode' },
];

const FILLED_BY_OPTIONS = [
  { value: 'owner', label: 'You' },
  { value: 'ai', label: 'Agent' },
];

const AttributeAskedWhenCell = memo(function AttributeAskedWhenCell({
  rowId,
  effectiveLabel,
  level,
  readOnly,
  onUpdateRow,
}: {
  rowId: string;
  effectiveLabel: string;
  level: FieldLevel;
  readOnly: boolean;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
}) {
  return (
    <Box className={`${classes.cell} ${classes.cellAskedWhen}`} role="cell">
      <NativeSelect
        label="Asked when"
        aria-label={UI.attributeAskedWhenSelect(effectiveLabel).name}
        data={ASKED_WHEN_OPTIONS}
        value={level}
        disabled={readOnly}
        onChange={(event) =>
          onUpdateRow(rowId, {
            level: event.currentTarget.value as 'series' | 'episode',
          })
        }
        variant="unstyled"
        classNames={{
          root: classes.cellInputRoot,
          label: classes.stackedLabel,
          input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
        }}
      />
    </Box>
  );
});

const AttributeFilledByCell = memo(function AttributeFilledByCell({
  rowId,
  effectiveLabel,
  filledBy,
  readOnly,
  onUpdateRow,
}: {
  rowId: string;
  effectiveLabel: string;
  filledBy: FieldFilledBy;
  readOnly: boolean;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
}) {
  return (
    <Box className={`${classes.cell} ${classes.cellFilledBy}`} role="cell">
      <Select
        label="Filled by"
        aria-label={UI.attributeFilledBySelect(effectiveLabel).name}
        data={FILLED_BY_OPTIONS}
        value={filledBy}
        disabled={readOnly}
        allowDeselect={false}
        onChange={(value) => {
          if (value) onUpdateRow(rowId, { filledBy: value as FieldFilledBy });
        }}
        leftSection={<ActorAvatar filledBy={filledBy} />}
        renderOption={renderFilledByOption}
        variant="unstyled"
        classNames={{
          root: classes.cellInputRoot,
          label: classes.stackedLabel,
          input: `${classes.cellInput} ${classes.filledByInput} ${TOUCH_INPUT.classNames.input}`,
        }}
      />
    </Box>
  );
});

const AttributeExpandedDetails = memo(function AttributeExpandedDetails({
  rowId,
  kind,
  keyPreview,
  readOnly,
  onUpdateRow,
}: {
  rowId: string;
  kind: FieldKind;
  keyPreview: string;
  readOnly: boolean;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
}) {
  return (
    <SimpleGrid
      cols={{ base: 1, sm: 2 }}
      spacing="md"
      verticalSpacing="sm"
      className={classes.attrExpand}
    >
      <NativeSelect
        label={UI.attributeKindSelect.name}
        data={KIND_OPTIONS}
        value={kind}
        disabled={readOnly}
        onChange={(event) => onUpdateRow(rowId, { kind: event.currentTarget.value as FieldKind })}
        {...TOUCH_INPUT}
      />
      <Input.Wrapper label="Key agents see" miw={0}>
        <Box className={classes.keyBox}>
          <Code>{keyPreview}</Code>
        </Box>
      </Input.Wrapper>
    </SimpleGrid>
  );
});

interface AttributeTableRowProps extends Pick<
  AttributeTableProps,
  | 'mode'
  | 'readOnly'
  | 'onUpdateRow'
  | 'onMoveRow'
  | 'onDuplicateRow'
  | 'onRemoveRow'
  | 'onUndoRemove'
> {
  row: AttributeRowDraft;
  rowIndex: number;
  colsClass: string | undefined;
  keyPreview: string;
  error?: string;
  reordered: boolean;
  changedElsewhere: boolean;
  autoFocusValue: boolean;
  registerNameRef: (rowId: string, el: HTMLTextAreaElement | null) => void;
  registerValueRef: (rowId: string, el: HTMLTextAreaElement | null) => void;
  focusNameCell: (rowId: string) => void;
  focusNextOrAdd: (rowId: string) => void;
  /** This row is the table's one row in edit mode (expanded, fields wrap, cells top-aligned). */
  editing: boolean;
  onStartEditing: (rowId: string) => void;
}

/** A field (not an action button or the drag handle) took focus: the row enters edit mode. */
function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT')
  );
}

export const AttributeTableRow = memo(function AttributeTableRow({
  row,
  rowIndex,
  colsClass,
  keyPreview,
  error,
  reordered,
  changedElsewhere,
  autoFocusValue,
  registerNameRef,
  registerValueRef,
  focusNameCell,
  focusNextOrAdd,
  editing,
  onStartEditing,
  mode,
  readOnly,
  onUpdateRow,
  onMoveRow,
  onDuplicateRow,
  onRemoveRow,
  onUndoRemove,
}: AttributeTableRowProps) {
  const state = attributeRowState(row, mode, reordered);
  const isExpanded = !row.removed && editing;
  const rowRef = useRef<HTMLDivElement | null>(null);
  const wasExpandedRef = useRef(isExpanded);

  // Entering edit mode re-measures the autosized fields (they were pinned to one line at rest).
  useLayoutEffect(() => {
    if (isExpanded && !wasExpandedRef.current) {
      rowRef.current?.querySelectorAll('textarea').forEach((node) => {
        node.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    wasExpandedRef.current = isExpanded;
  }, [isExpanded]);

  if (row.removed) {
    return (
      <Draggable draggableId={row.id} index={rowIndex} isDragDisabled>
        {(dragProvided) => (
          <Box
            ref={dragProvided.innerRef}
            {...dragProvided.draggableProps}
            key={row.id}
            role="row"
            className={`${classes.row} ${colsClass}`}
            data-testid={TID.attributeRow}
            data-state="removed"
            data-expanded="false"
          >
            <Group gap="xs" align="center" wrap="wrap" className={classes.removedRow}>
              <TrashIcon size={16} aria-hidden="true" />
              <Text component="span" size="sm" c="dimmed" className={classes.wrapAnywhere}>
                <Text component="span" td="line-through" c="var(--mantine-color-text)">
                  {row.label.trim() || 'Untitled field'}
                </Text>
                {' will be removed when you save · '}
              </Text>
              <Button
                type="button"
                variant="subtle"
                size="compact-sm"
                disabled={readOnly}
                onClick={() => onUndoRemove(row.id)}
                {...TOUCH}
              >
                {UI.attributeUndoRemoveButton.name}
              </Button>
            </Group>
          </Box>
        )}
      </Draggable>
    );
  }

  const effectiveLabel = row.label.trim() || 'field';

  return (
    <Draggable draggableId={row.id} index={rowIndex} isDragDisabled={readOnly}>
      {(dragProvided, dragSnapshot) => (
        <Box
          ref={(node: HTMLDivElement | null) => {
            rowRef.current = node;
            dragProvided.innerRef(node);
          }}
          {...dragProvided.draggableProps}
          key={row.id}
          role="row"
          className={`${classes.row} ${colsClass}`}
          data-testid={TID.attributeRow}
          data-state={state}
          data-expanded={isExpanded ? 'true' : 'false'}
          data-dragging={dragSnapshot.isDragging ? 'true' : undefined}
          onFocusCapture={(event) => {
            if (isEditableTarget(event.target)) onStartEditing(row.id);
          }}
          onClick={(event) => {
            // A click on a read-only part of a resting row (not a control) enters edit mode.
            if (isExpanded) return;
            const target = event.target as Element | null;
            if (!target) return;
            if (isEditableTarget(target) || target.closest('button, [role="button"], a')) return;
            onStartEditing(row.id);
            focusNameCell(row.id);
          }}
        >
          <Box className={`${classes.cell} ${classes.cellIdx}`} role="cell">
            <IconAction
              label={UI.attributeDragHandle(effectiveLabel).name}
              variant="subtle"
              color="gray"
              size="sm"
              disabled={readOnly}
              mih={{ base: 44, sm: 28 }}
              miw={{ base: 44, sm: 28 }}
              className={classes.gripHandle}
              {...({
                ...dragProvided.dragHandleProps,
                onKeyDown: (event: KeyboardEvent<HTMLElement>) =>
                  onGripKeyDown(event, row.id, (direction) => onMoveRow(row.id, direction)),
              } as object)}
            >
              <DotsSixVerticalIcon size={16} />
            </IconAction>
          </Box>

          <AttributeNameCell
            rowId={row.id}
            label={row.label}
            readOnly={readOnly}
            error={error}
            changedElsewhere={changedElsewhere}
            registerRef={registerNameRef}
            onUpdateRow={onUpdateRow}
          />

          <AttributeDescriptionCell
            rowId={row.id}
            effectiveLabel={effectiveLabel}
            instruction={row.instruction}
            readOnly={readOnly}
            onUpdateRow={onUpdateRow}
          />

          {mode === 'channel' ? (
            <AttributeValueCell
              rowId={row.id}
              effectiveLabel={effectiveLabel}
              value={row.value}
              kind={row.kind}
              readOnly={readOnly}
              autoFocusValue={autoFocusValue}
              registerRef={registerValueRef}
              onUpdateRow={onUpdateRow}
              focusNextOrAdd={focusNextOrAdd}
            />
          ) : (
            <>
              <AttributeAskedWhenCell
                rowId={row.id}
                effectiveLabel={effectiveLabel}
                level={row.level}
                readOnly={readOnly}
                onUpdateRow={onUpdateRow}
              />
              <AttributeFilledByCell
                rowId={row.id}
                effectiveLabel={effectiveLabel}
                filledBy={row.filledBy}
                readOnly={readOnly}
                onUpdateRow={onUpdateRow}
              />
            </>
          )}

          <Box className={`${classes.cell} ${classes.cellAct}`} role="cell">
            {/* Two row actions: shown as icons, no menu (docs/ui-guide.md §12.3, RULE-row-actions). */}
            <Group gap={2} wrap="nowrap" className={classes.actGroup}>
              <IconAction
                label={UI.attributeDuplicateButton(effectiveLabel).name}
                variant="subtle"
                color="gray"
                disabled={readOnly}
                mih={{ base: 44, sm: 30 }}
                miw={{ base: 44, sm: 30 }}
                onClick={() => onDuplicateRow(row.id)}
              >
                <CopyIcon size={16} />
              </IconAction>
              <IconAction
                label={UI.attributeRemoveButton(effectiveLabel).name}
                variant="subtle"
                color="gray"
                disabled={readOnly}
                mih={{ base: 44, sm: 30 }}
                miw={{ base: 44, sm: 30 }}
                onClick={() => onRemoveRow(row.id)}
              >
                <TrashIcon size={16} />
              </IconAction>
            </Group>
          </Box>

          {isExpanded ? (
            <AttributeExpandedDetails
              rowId={row.id}
              kind={row.kind}
              keyPreview={keyPreview}
              readOnly={readOnly}
              onUpdateRow={onUpdateRow}
            />
          ) : null}
        </Box>
      )}
    </Draggable>
  );
});
