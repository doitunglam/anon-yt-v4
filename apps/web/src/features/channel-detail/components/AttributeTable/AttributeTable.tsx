import type { PresetField } from '@aio/contract';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DragDropContext, Droppable, type DropResult } from '@hello-pangea/dnd';
import { Alert, Box, Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { PlusIcon, ArrowClockwiseIcon } from '@phosphor-icons/react';
import { InfoTip, TID, UI, useCloseOnOutsidePress } from '../../../../shared/ui';
import { slugPreview, type AttributeTableProps } from '../../model/attributeTableModel';
import { AttributeTableRow } from './AttributeTableRow';
export * from '../../model/attributeTableModel';
import classes from './AttributeTable.module.css';
import { CheckListTable, type CheckListTableProps } from './CheckListTable';

const AttributeTableHeader = memo(function AttributeTableHeader({
  mode,
  colsClass,
}: {
  mode: AttributeTableProps['mode'];
  colsClass: string | undefined;
}) {
  return (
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
          <InfoTip subject="Value" description="This channel's answer. Used in every episode." />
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
  );
});

const AttributeTableSuggestions = memo(function AttributeTableSuggestions({
  suggestions,
  nicheLabel,
  readOnly,
  onAddSuggestion,
}: {
  suggestions: ReadonlyArray<PresetField>;
  nicheLabel: string;
  readOnly: boolean;
  onAddSuggestion: (preset: PresetField) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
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
  );
});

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

const FieldAttributeTable = memo(function FieldAttributeTable({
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
  const tableRef = useRef<HTMLDivElement>(null);
  const handledFocusSeqRef = useRef(0);
  /** The one row in edit mode: clicking or focusing a row expands it; leaving the table collapses it. */
  const [editingId, setEditingId] = useState<string | null>(null);

  const closeEditing = useCallback(() => setEditingId(null), []);
  const regions = useMemo(() => [tableRef], []);
  const isInsidePortal = useCallback(
    (target: Node) =>
      Boolean(
        tableRef.current?.querySelector('[aria-haspopup="dialog"][aria-expanded="true"]') &&
        target instanceof Element &&
        target.closest(`[data-testid="${TID.infoTipPopover}"]`),
      ),
    [],
  );

  useCloseOnOutsidePress({
    opened: editingId !== null,
    onClose: closeEditing,
    regions,
    isInsidePortal,
  });

  const registerNameRef = useCallback((rowId: string, el: HTMLTextAreaElement | null) => {
    if (el) nameRefs.current.set(rowId, el);
    else nameRefs.current.delete(rowId);
  }, []);

  const registerValueRef = useCallback((rowId: string, el: HTMLTextAreaElement | null) => {
    if (el) valueRefs.current.set(rowId, el);
    else valueRefs.current.delete(rowId);
  }, []);

  const focusNameCell = useCallback((rowId: string) => {
    nameRefs.current.get(rowId)?.focus();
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
  const activeRowsRef = useRef(activeRows);
  activeRowsRef.current = activeRows;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const onAddRowRef = useRef(onAddRow);
  onAddRowRef.current = onAddRow;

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

  const prevEditingIdRef = useRef<string | null>(null);
  const escapeTriggeredRef = useRef(false);
  const suppressFocusExpandRef = useRef(false);

  const handleStartEditing = useCallback((rowId: string) => {
    if (suppressFocusExpandRef.current) return;
    setEditingId(rowId);
  }, []);

  useEffect(() => {
    if (editingId === null) {
      escapeTriggeredRef.current = false;
      return undefined;
    }
    const onKeyDownCapture = (event: KeyboardEvent) => {
      escapeTriggeredRef.current = event.key === 'Escape';
    };
    const onPointerDownCapture = () => {
      escapeTriggeredRef.current = false;
    };
    document.addEventListener('keydown', onKeyDownCapture, true);
    document.addEventListener('pointerdown', onPointerDownCapture, true);
    return () => {
      document.removeEventListener('keydown', onKeyDownCapture, true);
      document.removeEventListener('pointerdown', onPointerDownCapture, true);
    };
  }, [editingId]);

  useLayoutEffect(() => {
    const prevId = prevEditingIdRef.current;
    prevEditingIdRef.current = editingId;
    if (prevId === null || editingId !== null || !escapeTriggeredRef.current) {
      return;
    }
    escapeTriggeredRef.current = false;
    const active = document.activeElement;
    // Keep focus on the same resting cell when it stays mounted; if an expanded-only control
    // (such as Kind) unmounted and dropped focus to body, return focus to that row's Name cell
    // without re-opening edit mode.
    if (tableRef.current?.isConnected && (!active || active === document.body)) {
      suppressFocusExpandRef.current = true;
      try {
        nameRefs.current.get(prevId)?.focus();
      } finally {
        suppressFocusExpandRef.current = false;
      }
    }
  }, [editingId]);

  const focusNextOrAdd = useCallback((rowId: string) => {
    if (readOnlyRef.current) return;
    const currentActive = activeRowsRef.current;
    const idx = currentActive.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    if (idx === currentActive.length - 1) {
      onAddRowRef.current();
      return;
    }
    const nextRow = currentActive[idx + 1];
    if (nextRow) {
      nameRefs.current.get(nextRow.id)?.focus();
    }
  }, []);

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
      <Box ref={tableRef} className={classes.tableFrame} role="table" aria-label={ariaLabel}>
        <AttributeTableHeader mode={mode} colsClass={colsClass} />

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
                    error={errors?.[row.id]}
                    reordered={reorderedIds?.has(row.id) ?? false}
                    changedElsewhere={changedElsewhereIds?.has(row.id) ?? false}
                    autoFocusValue={
                      focusRequest?.field === 'value' && focusRequest.rowId === row.id
                    }
                    registerNameRef={registerNameRef}
                    registerValueRef={registerValueRef}
                    focusNameCell={focusNameCell}
                    focusNextOrAdd={focusNextOrAdd}
                    mode={mode}
                    editing={editingId === row.id}
                    onStartEditing={handleStartEditing}
                    readOnly={readOnly}
                    onUpdateRow={onUpdateRow}
                    onMoveRow={onMoveRow}
                    onDuplicateRow={onDuplicateRow}
                    onRemoveRow={onRemoveRow}
                    onUndoRemove={onUndoRemove}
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

      <AttributeTableSuggestions
        suggestions={suggestions}
        nicheLabel={nicheLabel}
        readOnly={readOnly}
        onAddSuggestion={onAddSuggestion}
      />
    </Stack>
  );
});
