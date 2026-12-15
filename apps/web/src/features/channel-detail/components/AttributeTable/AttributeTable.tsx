import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { DragDropContext, Droppable, type DropResult } from '@hello-pangea/dnd';
import { Alert, Box, Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { PlusIcon, ArrowClockwiseIcon } from '@phosphor-icons/react';
import { InfoTip } from '../../../../shared/ui';
import { UI } from '../../../../shared/ui';
import { slugPreview, type AttributeTableProps } from '../../model/attributeTableModel';
import { AttributeTableRow } from './AttributeTableRow';
export * from '../../model/attributeTableModel';
import classes from './AttributeTable.module.css';
import { CheckListTable, type CheckListTableProps } from './CheckListTable';

/**
 * Reusable inline attribute-table editor (`RULE-attribute-table`, `REQ-channel-034`,
 * docs/ui-guide.md §12.3).
 *
 * Supports two modes:
 * - `'channel'` inside `EditChannelModal` (`# · Name · Description (i) · Value (i) · ☰`)
 * - `'series-episode'` inside `EditFieldsModal` (`# · Name · Description (i) · Asked when · Filled by · ☰`)
 */
export function AttributeTable(props: AttributeTableProps | CheckListTableProps): ReactNode {
  if (props.mode === 'checks') return <CheckListTable {...props} />;
  return <FieldAttributeTable {...props} />;
}

function FieldAttributeTable({
  mode,
  ariaLabel,
  rows,
  definitions = [],
  readOnly,
  errors,
  reorderedIds,
  focusRequest,
  nicheLabel,
  suggestions,
  onUpdateRow,
  onMoveRow,
  onDuplicateRow,
  onRemoveRow,
  onUndoRemove,
  onAddRow,
  onAddSuggestion,
  changedElsewhereIds,
  conflict = false,
  loadingLatest = false,
  onLoadLatest,
}: AttributeTableProps): ReactNode {
  const conflictButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (conflict) conflictButtonRef.current?.focus();
  }, [conflict]);
  const nameRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const valueRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const handledFocusSeqRef = useRef(0);
  const pointerDownRef = useRef(false);
  const pendingBlurRef = useRef(false);
  /** The one row in edit mode: clicking or focusing a row expands it; leaving the table collapses it. */
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    let pointerTimer: ReturnType<typeof setTimeout> | undefined;
    const onPointerDown = () => {
      clearTimeout(pointerTimer);
      pointerDownRef.current = true;
    };
    const finishPointer = () => {
      pointerDownRef.current = false;
      if (pendingBlurRef.current) {
        pendingBlurRef.current = false;
        setEditingId(null);
      }
    };
    const onPointerUp = () => {
      pointerTimer = setTimeout(finishPointer, 0);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('click', finishPointer, true);
    document.addEventListener('pointercancel', finishPointer, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('click', finishPointer, true);
      document.removeEventListener('pointercancel', finishPointer, true);
      clearTimeout(pointerTimer);
    };
  }, []);

  /**
   * Keep the newly focused control in view after a focus *expands its row* (D10).
   *
   * Focusing a row's field switches that row to edit mode, which grows it and shifts everything
   * below it — the browser already scrolled for the pre-expansion position, so a `Tab` or
   * `Shift+Tab` stop could end up under the sticky modal header or past the viewport edge. This
   * runs after that layout change and re-anchors the active control to the nearest edge (ui-
   * checklist E2, WCAG 2.2 SC 2.4.11: focus not obscured).
   */
  useLayoutEffect(() => {
    if (editingId === null) return;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !active.closest('[data-testid="attribute-row"]')) return;
    active.scrollIntoView?.({ block: 'center' });
  }, [editingId]);

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === handledFocusSeqRef.current) return;
    const node =
      focusRequest.field === 'name'
        ? nameRefs.current.get(focusRequest.rowId)
        : valueRefs.current.get(focusRequest.rowId);
    if (!node) return;
    handledFocusSeqRef.current = focusRequest.seq;
    setEditingId(focusRequest.rowId);
    node.focus();
    node.scrollIntoView?.({ block: 'center' });
  }, [focusRequest, rows]);

  const activeRows = rows.filter((row) => !row.removed);
  const takenKeys = new Set(definitions.map((definition) => definition.key));
  const previewKeys = new Map<string, string>();
  for (const level of (mode === 'channel' ? ['channel'] : ['series', 'episode']) as Array<
    'channel' | 'series' | 'episode'
  >) {
    for (const row of activeRows.filter((item) => item.level === level)) {
      const existing =
        row.key &&
        definitions.some((definition) => definition.key === row.key && definition.level === level);
      const key =
        existing || (row.key && !takenKeys.has(row.key))
          ? row.key!
          : slugPreview(row.label, takenKeys);
      previewKeys.set(row.id, key);
      takenKeys.add(key);
    }
  }
  const colsClass = mode === 'channel' ? classes.channelCols : classes.seriesEpisodeCols;

  const focusNextOrAdd = (rowId: string) => {
    if (readOnly) return;
    const idx = activeRows.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    if (idx === activeRows.length - 1) {
      onAddRow();
      return;
    }
    const nextRow = activeRows[idx + 1];
    if (nextRow) {
      nameRefs.current.get(nextRow.id)?.focus();
    }
  };

  /**
   * Row callbacks that keep their identity across renders, so a memoized row re-renders only when
   * its own values change; each forwards to the latest prop or closure.
   */
  const latestRef = useRef({
    focusNextOrAdd,
    onUpdateRow,
    onMoveRow,
    onDuplicateRow,
    onRemoveRow,
    onUndoRemove,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      focusNextOrAdd,
      onUpdateRow,
      onMoveRow,
      onDuplicateRow,
      onRemoveRow,
      onUndoRemove,
    };
  });
  const rowCallbacks = useMemo(
    () => ({
      focusNextOrAdd: (rowId: string) => latestRef.current.focusNextOrAdd(rowId),
      onUpdateRow: (rowId: string, patch: Parameters<AttributeTableProps['onUpdateRow']>[1]) =>
        latestRef.current.onUpdateRow(rowId, patch),
      onMoveRow: (rowId: string, direction: -1 | 1) =>
        latestRef.current.onMoveRow(rowId, direction),
      onDuplicateRow: (rowId: string) => latestRef.current.onDuplicateRow(rowId),
      onRemoveRow: (rowId: string) => latestRef.current.onRemoveRow(rowId),
      onUndoRemove: (rowId: string) => latestRef.current.onUndoRemove(rowId),
    }),
    [],
  );

  /** Drop = repeated one-step moves through the existing `onMoveRow` (active rows only). */
  const handleDragEnd = (result: DropResult) => {
    const { source, destination, draggableId } = result;
    if (!destination || destination.index === source.index) return;
    const activeIds = rows.filter((row) => !row.removed).map((row) => row.id);
    const order = rows.map((row) => row.id);
    order.splice(source.index, 1);
    order.splice(destination.index, 0, draggableId);
    const removedIds = new Set(rows.filter((row) => row.removed).map((row) => row.id));
    const from = activeIds.indexOf(draggableId);
    const to = order.filter((id) => !removedIds.has(id)).indexOf(draggableId);
    const direction = to > from ? 1 : -1;
    for (let step = 0; step < Math.abs(to - from); step += 1) onMoveRow(draggableId, direction);
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    // Portaled Select dropdowns keep focus on their input, so leaving the table means done editing.
    if (pointerDownRef.current) pendingBlurRef.current = true;
    else setEditingId(null);
  };

  return (
    <Stack gap="xs">
      {conflict ? (
        <Alert
          color="yellow"
          variant="light"
          icon={<ArrowClockwiseIcon size={18} />}
          title="Fields changed in another tab."
        >
          <Button
            type="button"
            ref={conflictButtonRef}
            variant="default"
            size="compact-sm"
            loading={loadingLatest}
            onClick={onLoadLatest}
            mih={{ base: 44, sm: 28 }}
          >
            Load latest fields
          </Button>
        </Alert>
      ) : null}
      <Box className={classes.tableFrame} role="table" aria-label={ariaLabel} onBlur={handleBlur}>
        <Box className={`${classes.attrHead} ${colsClass}`} role="row">
          <Box className={classes.headCell} role="columnheader">
            <VisuallyHidden>Order</VisuallyHidden>
          </Box>
          <Box className={classes.headCell} role="columnheader">
            <Text component="span" size="xs" fw={600} c="dimmed">
              Name
            </Text>
          </Box>
          <Box className={classes.headCell} role="columnheader">
            <Text component="span" size="xs" fw={600} c="dimmed">
              Description
            </Text>
            <InfoTip
              subject="Description"
              description="What this field means. Agents read it, so write it for them."
            />
          </Box>
          {mode === 'channel' ? (
            <Box className={classes.headCell} role="columnheader">
              <Text component="span" size="xs" fw={600} c="dimmed">
                Value
              </Text>
              <InfoTip
                subject="Value"
                description="This channel's answer. Used in every episode."
              />
            </Box>
          ) : (
            <>
              <Box className={classes.headCell} role="columnheader">
                <Text component="span" size="xs" fw={600} c="dimmed">
                  Asked when
                </Text>
              </Box>
              <Box className={classes.headCell} role="columnheader">
                <Text component="span" size="xs" fw={600} c="dimmed">
                  Filled by
                </Text>
              </Box>
            </>
          )}
          <Box className={classes.headCell} role="columnheader">
            <VisuallyHidden>Actions</VisuallyHidden>
          </Box>
        </Box>

        <DragDropContext onDragEnd={handleDragEnd}>
          <Droppable droppableId={`attribute-rows-${mode}`}>
            {(dropProvided) => (
              <Box ref={dropProvided.innerRef} {...dropProvided.droppableProps}>
                {rows.map((row, rowIndex) => (
                  <AttributeTableRow
                    key={row.id}
                    row={row}
                    rowIndex={rowIndex}
                    colsClass={colsClass}
                    keyPreview={previewKeys.get(row.id) ?? slugPreview(row.label)}
                    nameRefs={nameRefs}
                    valueRefs={valueRefs}
                    mode={mode}
                    editing={editingId === row.id}
                    onStartEditing={setEditingId}
                    readOnly={readOnly}
                    error={errors?.[row.id]}
                    reordered={reorderedIds?.has(row.id) ?? false}
                    autoFocusValue={
                      focusRequest?.field === 'value' && focusRequest.rowId === row.id
                    }
                    changedElsewhere={changedElsewhereIds?.has(row.id) ?? false}
                    {...rowCallbacks}
                  />
                ))}
                {dropProvided.placeholder}
              </Box>
            )}
          </Droppable>
        </DragDropContext>

        <Button
          type="button"
          variant="subtle"
          color="cobalt"
          leftSection={<PlusIcon size={16} />}
          disabled={readOnly}
          onClick={onAddRow}
          justify="flex-start"
          className={classes.addRowBtn}
          mih={44}
        >
          {UI.attributeAddRowButton.name}
        </Button>
      </Box>

      {suggestions.length > 0 ? (
        <Group gap="xs" align="center" wrap="wrap">
          <Text size="xs" c="dimmed">
            {`Suggested for ${nicheLabel} channels:`}
          </Text>
          {suggestions.map((preset) => (
            <Button
              key={preset.key}
              type="button"
              variant="default"
              size="compact-sm"
              radius="xl"
              leftSection={<PlusIcon size={14} />}
              disabled={readOnly}
              onClick={() => onAddSuggestion(preset)}
              mih={{ base: 44, sm: 28 }}
            >
              {preset.label}
            </Button>
          ))}
        </Group>
      ) : null}
    </Stack>
  );
}
