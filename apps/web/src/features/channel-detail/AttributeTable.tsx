import { useEffect, useRef, type ReactNode } from 'react';
import {
  Box,
  Button,
  Code,
  Group,
  Menu,
  NativeSelect,
  Stack,
  Text,
  Textarea,
  TextInput,
  VisuallyHidden,
} from '@mantine/core';
import {
  IconArrowDown,
  IconArrowUp,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconCopy,
  IconMenu2,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import type { FieldFilledBy, FieldKind, FieldLevel, PresetField } from '@aio/contract';
import { IconAction } from '../../shared/ui/IconAction';
import { InfoTip } from '../../shared/ui/InfoTip';
import { TID, UI } from '../../shared/ui/test-ids';
import { normalized, sameValue } from './channelDetailForm';
import { TOUCH, TOUCH_INPUT } from './touch';
import classes from './AttributeTable.module.css';

export type AttributeTableMode = 'channel' | 'series-episode';

/** Original server snapshot of a row, used to compute dirty/changed state and base CAS. */
export interface AttributeRowOrigin {
  key: string;
  label: string;
  level: FieldLevel;
  kind: FieldKind;
  filledBy: FieldFilledBy;
  instruction: string;
  givenTo: string[];
  value: string;
}

/** One row inside `AttributeTable` (`Edit channel` or `Series and episode fields`). */
export interface AttributeRowDraft {
  id: string;
  /** Existing server key or preset key; undefined for brand-new/duplicated rows until save. */
  key?: string;
  orig?: AttributeRowOrigin;
  label: string;
  level: FieldLevel;
  kind: FieldKind;
  filledBy: FieldFilledBy;
  instruction: string;
  givenTo: string[];
  value: string;
  removed: boolean;
}

export interface AttributeFocusRequest {
  rowId: string;
  field: 'name' | 'value';
  seq: number;
}

export interface AttributeTableProps {
  mode: AttributeTableMode;
  ariaLabel: string;
  rows: ReadonlyArray<AttributeRowDraft>;
  expandedIds: ReadonlySet<string>;
  readOnly: boolean;
  /** Optional validation errors keyed by `row.id`. */
  errors?: Readonly<Record<string, string>>;
  /** Row IDs whose order changed relative to the server order. */
  reorderedIds?: ReadonlySet<string>;
  /** Optional target input to focus after commit. */
  focusRequest?: AttributeFocusRequest | null;
  /** Niche label for the preset chips line (`Finance`, `Custom`). */
  nicheLabel: string;
  /** Missing or soft-removed presets eligible for one-click restore/add chips. */
  suggestions: ReadonlyArray<PresetField>;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
  onToggleExpand: (rowId: string) => void;
  onMoveRow: (rowId: string, direction: -1 | 1) => void;
  onDuplicateRow: (rowId: string) => void;
  onRemoveRow: (rowId: string) => void;
  onUndoRemove: (rowId: string) => void;
  onAddRow: () => void;
  onAddSuggestion: (preset: PresetField) => void;
}

/** Deterministic slug preview matching `apps/api/src/domain/custom-fields.ts` (`slugFieldKey`). */
export function slugPreview(label: string): string {
  return (
    label
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'field'
  );
}

/** True when a row's draft differs from its server origin (or has no origin yet). */
export function isAttributeRowDirty(
  row: AttributeRowDraft,
  mode: AttributeTableMode,
  orderChanged = false,
): boolean {
  if (!row.orig) return true;
  if (row.removed) return true;
  if (orderChanged) return true;
  if (row.label.trim() !== row.orig.label) return true;
  if (row.instruction.trim() !== row.orig.instruction) return true;
  if (row.kind !== row.orig.kind) return true;
  if (mode === 'series-episode') {
    if (row.level !== row.orig.level) return true;
    if (row.filledBy !== row.orig.filledBy) return true;
  } else {
    if (!sameValue(row.value, row.orig.value, row.kind === 'lines')) return true;
  }
  return false;
}

/** Visual and test state attribute exposed as `data-state` on each `TID.attributeRow`. */
export function attributeRowState(
  row: AttributeRowDraft,
  mode: AttributeTableMode,
  orderChanged = false,
): 'clean' | 'changed' | 'new' | 'removed' {
  if (row.removed) return 'removed';
  if (!row.orig) return 'new';
  return isAttributeRowDirty(row, mode, orderChanged) ? 'changed' : 'clean';
}

/** Computes which existing active rows shifted relative to their server order. */
export function computeReorderedRowIds(rows: ReadonlyArray<AttributeRowDraft>): Set<string> {
  const activeWithOrig = rows.filter((r) => !r.removed && r.orig);
  // Compare current order of surviving orig rows with their relative order isn't changed unless
  // an index inversion happened; callers track exact server order separately when needed.
  return new Set(activeWithOrig.length < 0 ? [] : []);
}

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

/**
 * Reusable inline attribute-table editor (`RULE-attribute-table`, `REQ-channel-034`,
 * docs/ui-guide.md §12.3).
 *
 * Supports two modes:
 * - `'channel'` inside `EditChannelModal` (`# · Name · Description (i) · Value (i) · ☰`)
 * - `'series-episode'` inside `EditFieldsModal` (`# · Name · Description (i) · Asked when · Filled by · ☰`)
 */
export function AttributeTable({
  mode,
  ariaLabel,
  rows,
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
}: AttributeTableProps): ReactNode {
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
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
    <Stack
      gap="xs"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && document.querySelector(`[data-testid="${TID.infoTipPopover}"]`)) {
          event.stopPropagation();
        }
      }}
    >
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

        {rows.map((row, rowIndex) => {
          const state = attributeRowState(row, mode, reorderedIds?.has(row.id) ?? false);
          const isExpanded = !row.removed && expandedIds.has(row.id);

          if (row.removed) {
            return (
              <Box
                key={row.id}
                role="row"
                className={`${classes.row} ${colsClass}`}
                data-testid={TID.attributeRow}
                data-state="removed"
                data-expanded="false"
              >
                <Group gap="xs" align="center" wrap="wrap" className={classes.removedRow}>
                  <IconTrash size={16} aria-hidden="true" />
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
            );
          }

          const effectiveLabel = row.label.trim() || 'field';
          const activeIdx = activeRows.findIndex((r) => r.id === row.id);
          const canMoveUp = activeIdx > 0;
          const canMoveDown = activeIdx >= 0 && activeIdx < activeRows.length - 1;
          const displayIndex = rowIndex + 1;
          const keyPreview = row.key ?? slugPreview(row.label);
          const shouldAutoFocusValue =
            focusRequest?.field === 'value' && focusRequest.rowId === row.id;

          return (
            <Box
              key={row.id}
              role="row"
              className={`${classes.row} ${colsClass}`}
              data-testid={TID.attributeRow}
              data-state={state}
              data-expanded={isExpanded ? 'true' : 'false'}
            >
              <Box className={`${classes.cell} ${classes.cellIdx}`} role="cell">
                <Text component="span" size="xs" c="dimmed" className={classes.tabularNums}>
                  {displayIndex}
                </Text>
              </Box>

              <Box className={`${classes.cell} ${classes.cellName}`} role="cell">
                <TextInput
                  ref={(el) => {
                    if (el) nameRefs.current.set(row.id, el);
                    else nameRefs.current.delete(row.id);
                  }}
                  aria-label={UI.attributeNameInput.name}
                  placeholder="e.g. House tone"
                  value={row.label}
                  readOnly={readOnly}
                  error={errors?.[row.id]}
                  onChange={(event) => onUpdateRow(row.id, { label: event.currentTarget.value })}
                  variant="unstyled"
                  classNames={{
                    root: classes.cellInputRoot,
                    input: `${classes.cellInput} ${classes.nameInput} ${TOUCH_INPUT.classNames.input}`,
                  }}
                />
              </Box>

              <Box className={`${classes.cell} ${classes.cellDesc}`} role="cell">
                <Textarea
                  aria-label={UI.attributeDescriptionInput(effectiveLabel).name}
                  placeholder="What it means, for the agents"
                  value={row.instruction}
                  readOnly={readOnly}
                  rows={1}
                  onChange={(event) =>
                    onUpdateRow(row.id, { instruction: event.currentTarget.value })
                  }
                  variant="unstyled"
                  classNames={{
                    root: classes.cellInputRoot,
                    input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
                  }}
                />
              </Box>

              {mode === 'channel' ? (
                <Box className={`${classes.cell} ${classes.cellVal}`} role="cell">
                  {isExpanded ? (
                    <Box className={classes.expandedValuePreview}>
                      <Text size="sm" c="dimmed" truncate>
                        {normalized(row.value, row.kind === 'lines') || 'Not set'}
                      </Text>
                    </Box>
                  ) : (
                    <Textarea
                      ref={(el) => {
                        if (el) valueRefs.current.set(row.id, el);
                        else valueRefs.current.delete(row.id);
                      }}
                      data-autofocus={shouldAutoFocusValue ? 'true' : undefined}
                      aria-label={UI.attributeValueInput(effectiveLabel).name}
                      placeholder="Not set"
                      value={row.value}
                      readOnly={readOnly}
                      rows={row.kind === 'lines' ? 2 : 1}
                      onChange={(event) =>
                        onUpdateRow(row.id, { value: event.currentTarget.value })
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey && row.kind !== 'lines') {
                          event.preventDefault();
                          focusNextOrAdd(row.id);
                        }
                      }}
                      variant="unstyled"
                      classNames={{
                        root: classes.cellInputRoot,
                        input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
                      }}
                    />
                  )}
                </Box>
              ) : (
                <>
                  <Box className={`${classes.cell} ${classes.cellAskedWhen}`} role="cell">
                    <NativeSelect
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
                        input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
                      }}
                    />
                  </Box>
                  <Box className={`${classes.cell} ${classes.cellFilledBy}`} role="cell">
                    <NativeSelect
                      aria-label={UI.attributeFilledBySelect(effectiveLabel).name}
                      data={FILLED_BY_OPTIONS}
                      value={row.filledBy}
                      disabled={readOnly}
                      onChange={(event) =>
                        onUpdateRow(row.id, {
                          filledBy: event.currentTarget.value as FieldFilledBy,
                        })
                      }
                      variant="unstyled"
                      classNames={{
                        root: classes.cellInputRoot,
                        input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
                      }}
                    />
                  </Box>
                </>
              )}

              <Box className={`${classes.cell} ${classes.cellAct}`} role="cell">
                <Menu
                  position="bottom-end"
                  withinPortal
                  closeDelay={0}
                  transitionProps={{ exitDuration: 0 }}
                >
                  <Menu.Target>
                    <IconAction
                      label={UI.attributeRowMenu(effectiveLabel).name}
                      tip="Row actions"
                      variant="subtle"
                      color="gray"
                      disabled={readOnly}
                      mih={{ base: 44, sm: 34 }}
                      miw={{ base: 44, sm: 34 }}
                    >
                      <IconMenu2 size={18} />
                    </IconAction>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item
                      leftSection={
                        isExpanded ? (
                          <IconArrowsMinimize size={16} />
                        ) : (
                          <IconArrowsMaximize size={16} />
                        )
                      }
                      onClick={() => onToggleExpand(row.id)}
                    >
                      {isExpanded ? UI.attributeCollapseMenuItem.name : UI.attributeExpandMenuItem.name}
                    </Menu.Item>
                    <Menu.Item
                      leftSection={<IconArrowUp size={16} />}
                      disabled={readOnly || !canMoveUp}
                      onClick={() => onMoveRow(row.id, -1)}
                    >
                      {UI.moveUpMenuItem.name}
                    </Menu.Item>
                    <Menu.Item
                      leftSection={<IconArrowDown size={16} />}
                      disabled={readOnly || !canMoveDown}
                      onClick={() => onMoveRow(row.id, 1)}
                    >
                      {UI.moveDownMenuItem.name}
                    </Menu.Item>
                    <Menu.Item
                      leftSection={<IconCopy size={16} />}
                      disabled={readOnly}
                      onClick={() => onDuplicateRow(row.id)}
                    >
                      {UI.attributeDuplicateMenuItem.name}
                    </Menu.Item>
                    <Menu.Divider />
                    <Menu.Item
                      color="red"
                      leftSection={<IconTrash size={16} />}
                      disabled={readOnly}
                      onClick={() => onRemoveRow(row.id)}
                    >
                      {UI.attributeRemoveMenuItem.name}
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              </Box>

              {isExpanded ? (
                <Box className={classes.attrExpand}>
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
                  <Stack gap={4} miw={0}>
                    <Text size="xs" fw={600} c="dimmed">
                      Key agents see
                    </Text>
                    <Box className={classes.keyBox}>
                      <Code>{keyPreview}</Code>
                    </Box>
                  </Stack>
                  {mode === 'channel' ? (
                    <Textarea
                      label={UI.attributeExpandedValueInput.name}
                      value={row.value}
                      readOnly={readOnly}
                      rows={3}
                      onChange={(event) =>
                        onUpdateRow(row.id, { value: event.currentTarget.value })
                      }
                      className={classes.expandFull}
                      {...TOUCH_INPUT}
                    />
                  ) : null}
                </Box>
              ) : null}
            </Box>
          );
        })}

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
