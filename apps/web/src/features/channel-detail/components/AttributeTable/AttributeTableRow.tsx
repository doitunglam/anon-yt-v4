import type { KeyboardEvent, ReactNode } from 'react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { Draggable } from '@hello-pangea/dnd';
import {
  Badge,
  Box,
  Button,
  Code,
  Group,
  Input,
  NativeSelect,
  Select,
  SimpleGrid,
  Text,
  Textarea,
} from '@mantine/core';
import { CopyIcon, DotsSixVerticalIcon, TrashIcon } from '@phosphor-icons/react';
import type { FieldFilledBy, FieldKind } from '@aio/contract';
import { ActorAvatar, renderFilledByOption } from './AttributeActorOption';
import { IconAction } from '../../../../shared/ui';
import { TID, UI } from '../../../../shared/ui';
import {
  attributeRowState,
  slugPreview,
  type AttributeTableProps,
  type AttributeRowDraft,
} from '../../model/attributeTableModel';
import { TOUCH, TOUCH_INPUT } from '../../model/touch';
import classes from './AttributeTable.module.css';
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

/** Textarea cells grow to show their full contents when focused or expanded. */
const CELL_AUTOSIZE = { autosize: true, minRows: 1 } as const;

/**
 * The text a resting cell paints (D10).
 *
 * `text-overflow: ellipsis` on a `<textarea>` is non-standard: Chrome 120 (the BackstopJS image)
 * paints nothing, so a clipped cell ended in a hard cut ("Who every episode is writt"). The resting
 * value therefore renders as a block text element, whose ellipsis every engine paints, laid over the
 * still-focusable textarea — same control, same tab stop, same accessible name; only the painted
 * text is this node, which is `aria-hidden` so the textarea stays the one announcement.
 */
function RestingCellText({
  value,
  placeholder,
  field,
  strong = false,
}: {
  value: string;
  placeholder: string;
  field: string;
  strong?: boolean;
}) {
  const empty = value.trim().length === 0;
  return (
    <Text
      component="span"
      size="sm"
      truncate
      aria-hidden
      data-testid={TID.attributeCellText}
      data-field={field}
      data-empty={empty ? 'true' : undefined}
      className={`${classes.cellText} ${classes.cellTextLine}`}
      c={empty ? 'var(--mantine-color-placeholder)' : undefined}
      fw={strong ? 600 : undefined}
    >
      {empty ? placeholder : value}
    </Text>
  );
}

/**
 * Wraps one cell's control so the resting text can sit exactly over it (`Mantine`'s documented
 * `inputContainer` render prop): the box only ever holds the input, so the text centres on the
 * input's own line box at every width, beside a stacked label or an error line as well.
 */
function cellInputContainer(field: string, rest: ReactNode) {
  return (children: ReactNode) => (
    <Box className={classes.cellControl}>
      {children}
      {rest}
    </Box>
  );
}

interface AttributeTableRowProps extends Pick<
  AttributeTableProps,
  | 'mode'
  | 'readOnly'
  | 'errors'
  | 'reorderedIds'
  | 'focusRequest'
  | 'onUpdateRow'
  | 'onMoveRow'
  | 'onDuplicateRow'
  | 'onRemoveRow'
  | 'onUndoRemove'
  | 'changedElsewhereIds'
> {
  row: AttributeRowDraft;
  rowIndex: number;
  colsClass: string | undefined;
  previewKeys: ReadonlyMap<string, string>;
  nameRefs: RefObject<Map<string, HTMLTextAreaElement>>;
  valueRefs: RefObject<Map<string, HTMLTextAreaElement>>;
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

export function AttributeTableRow({
  row,
  rowIndex,
  colsClass,
  previewKeys,
  nameRefs,
  valueRefs,
  focusNextOrAdd,
  editing,
  onStartEditing,
  mode,
  readOnly,
  errors,
  reorderedIds,
  focusRequest,
  onUpdateRow,
  onMoveRow,
  onDuplicateRow,
  onRemoveRow,
  onUndoRemove,
  changedElsewhereIds,
}: AttributeTableRowProps) {
  const state = attributeRowState(row, mode, reorderedIds?.has(row.id) ?? false);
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
  const keyPreview = previewKeys.get(row.id) ?? slugPreview(row.label);
  const shouldAutoFocusValue = focusRequest?.field === 'value' && focusRequest.rowId === row.id;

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
            nameRefs.current.get(row.id)?.focus();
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

          <Box className={`${classes.cell} ${classes.cellName}`} role="cell">
            <Textarea
              ref={(el) => {
                if (el) nameRefs.current.set(row.id, el);
                else nameRefs.current.delete(row.id);
              }}
              aria-label={UI.attributeNameInput.name}
              placeholder="e.g. House tone"
              value={row.label}
              readOnly={readOnly}
              {...CELL_AUTOSIZE}
              error={errors?.[row.id]}
              onChange={(event) => onUpdateRow(row.id, { label: event.currentTarget.value })}
              variant="unstyled"
              inputContainer={cellInputContainer(
                'name',
                <RestingCellText
                  value={row.label}
                  placeholder="e.g. House tone"
                  field="name"
                  strong
                />,
              )}
              classNames={{
                root: classes.cellInputRoot,
                input: `${classes.cellInput} ${classes.nameInput} ${TOUCH_INPUT.classNames.input}`,
              }}
            />
            {changedElsewhereIds?.has(row.id) ? (
              <Badge
                variant="light"
                color="yellow"
                radius="sm"
                tt="none"
                className={classes.changedBadge}
                data-testid={TID.changedElsewhereBadge}
              >
                Changed elsewhere
              </Badge>
            ) : null}
          </Box>

          <Box className={`${classes.cell} ${classes.cellDesc}`} role="cell">
            <Textarea
              label="Description"
              aria-label={UI.attributeDescriptionInput(effectiveLabel).name}
              placeholder="What it means, for the agents"
              value={row.instruction}
              readOnly={readOnly}
              {...CELL_AUTOSIZE}
              onChange={(event) => onUpdateRow(row.id, { instruction: event.currentTarget.value })}
              variant="unstyled"
              inputContainer={cellInputContainer(
                'description',
                <RestingCellText
                  value={row.instruction}
                  placeholder="What it means, for the agents"
                  field="description"
                />,
              )}
              classNames={{
                root: classes.cellInputRoot,
                label: classes.stackedLabel,
                input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
              }}
            />
          </Box>

          {mode === 'channel' ? (
            <Box className={`${classes.cell} ${classes.cellVal}`} role="cell">
              <Textarea
                ref={(el) => {
                  if (el) valueRefs.current.set(row.id, el);
                  else valueRefs.current.delete(row.id);
                }}
                data-autofocus={shouldAutoFocusValue ? 'true' : undefined}
                label="Value"
                aria-label={UI.attributeValueInput(effectiveLabel).name}
                placeholder="Not set"
                value={row.value}
                readOnly={readOnly}
                {...CELL_AUTOSIZE}
                onChange={(event) => onUpdateRow(row.id, { value: event.currentTarget.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && row.kind !== 'lines') {
                    event.preventDefault();
                    focusNextOrAdd(row.id);
                  }
                }}
                variant="unstyled"
                inputContainer={cellInputContainer(
                  'value',
                  <RestingCellText value={row.value} placeholder="Not set" field="value" />,
                )}
                classNames={{
                  root: classes.cellInputRoot,
                  label: classes.stackedLabel,
                  input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
                }}
              />
            </Box>
          ) : (
            <>
              <Box className={`${classes.cell} ${classes.cellAskedWhen}`} role="cell">
                <NativeSelect
                  label="Asked when"
                  aria-label={UI.attributeAskedWhenSelect(effectiveLabel).name}
                  data={ASKED_WHEN_OPTIONS}
                  value={row.level}
                  disabled={readOnly}
                  onChange={(event) =>
                    onUpdateRow(row.id, {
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
              <Box className={`${classes.cell} ${classes.cellFilledBy}`} role="cell">
                <Select
                  label="Filled by"
                  aria-label={UI.attributeFilledBySelect(effectiveLabel).name}
                  data={FILLED_BY_OPTIONS}
                  value={row.filledBy}
                  disabled={readOnly}
                  allowDeselect={false}
                  onChange={(value) => {
                    if (value) onUpdateRow(row.id, { filledBy: value as FieldFilledBy });
                  }}
                  leftSection={<ActorAvatar filledBy={row.filledBy} />}
                  renderOption={renderFilledByOption}
                  variant="unstyled"
                  classNames={{
                    root: classes.cellInputRoot,
                    label: classes.stackedLabel,
                    input: `${classes.cellInput} ${classes.filledByInput} ${TOUCH_INPUT.classNames.input}`,
                  }}
                />
              </Box>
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
            <SimpleGrid
              cols={{ base: 1, sm: 2 }}
              spacing="md"
              verticalSpacing="sm"
              className={classes.attrExpand}
            >
              <NativeSelect
                label={UI.attributeKindSelect.name}
                data={KIND_OPTIONS}
                value={row.kind}
                disabled={readOnly}
                onChange={(event) =>
                  onUpdateRow(row.id, { kind: event.currentTarget.value as FieldKind })
                }
                {...TOUCH_INPUT}
              />
              <Input.Wrapper label="Key agents see" miw={0}>
                <Box className={classes.keyBox}>
                  <Code>{keyPreview}</Code>
                </Box>
              </Input.Wrapper>
            </SimpleGrid>
          ) : null}
        </Box>
      )}
    </Draggable>
  );
}
