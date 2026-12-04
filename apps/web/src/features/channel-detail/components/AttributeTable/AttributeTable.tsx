import { useEffect, useRef, type ReactNode } from 'react';
import { Alert, Box, Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { IconPlus, IconRefresh } from '@tabler/icons-react';
import { FadeClamp, InfoTip } from '../../../../shared/ui';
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
  expandedIds,
  readOnly,
  errors,
  reorderedIds,
  focusRequest,
  nicheLabel,
  suggestions,
  onUpdateRow,
  onToggleExpand,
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
  const nameRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const valueRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const handledFocusSeqRef = useRef(0);

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === handledFocusSeqRef.current) return;
    const node =
      focusRequest.field === 'name'
        ? nameRefs.current.get(focusRequest.rowId)
        : valueRefs.current.get(focusRequest.rowId);
    if (!node) return;
    handledFocusSeqRef.current = focusRequest.seq;
    node.focus();
    node.scrollIntoView?.({ block: 'nearest' });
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

  return (
    <Stack gap="xs">
      {conflict ? (
        <Alert
          color="yellow"
          variant="light"
          icon={<IconRefresh size={18} />}
          title="Fields changed in another tab."
        >
          <Button
            type="button"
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
      <FadeClamp mode="list" label={ariaLabel} maxHeight={300}>
        <Box className={classes.tableFrame} role="table" aria-label={ariaLabel}>
          <Box className={`${classes.attrHead} ${colsClass}`} role="row">
            <Box className={classes.headCell} role="columnheader">
              <Text component="span" size="xs" fw={600} c="dimmed">
                #
              </Text>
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

          {rows.map((row, rowIndex) => (
            <AttributeTableRow
              key={row.id}
              row={row}
              rowIndex={rowIndex}
              activeRows={activeRows}
              colsClass={colsClass}
              previewKeys={previewKeys}
              nameRefs={nameRefs}
              valueRefs={valueRefs}
              focusNextOrAdd={focusNextOrAdd}
              mode={mode}
              expandedIds={expandedIds}
              readOnly={readOnly}
              errors={errors}
              reorderedIds={reorderedIds}
              focusRequest={focusRequest}
              onUpdateRow={onUpdateRow}
              onToggleExpand={onToggleExpand}
              onMoveRow={onMoveRow}
              onDuplicateRow={onDuplicateRow}
              onRemoveRow={onRemoveRow}
              onUndoRemove={onUndoRemove}
              changedElsewhereIds={changedElsewhereIds}
            />
          ))}

          <Button
            type="button"
            variant="subtle"
            color="cobalt"
            leftSection={<IconPlus size={16} />}
            disabled={readOnly}
            onClick={onAddRow}
            justify="flex-start"
            className={classes.addRowBtn}
            mih={44}
          >
            {UI.attributeAddRowButton.name}
          </Button>
        </Box>
      </FadeClamp>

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
              leftSection={<IconPlus size={14} />}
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
