import { memo, useCallback, type ReactNode } from 'react';
import {
  Badge,
  Box,
  Code,
  Group,
  Input,
  NativeSelect,
  Select,
  SimpleGrid,
  Text,
  Textarea,
} from '@mantine/core';
import { CopyIcon, TrashIcon } from '@phosphor-icons/react';
import type { FieldFilledBy, FieldKind, FieldLevel } from '@aio/contract';
import { IconAction, TID, UI } from '../../../../shared/ui';
import type { AttributeRowDraft } from '../../model/attributeTableModel';
import { TOUCH_INPUT } from '../../model/touch';
import { ActorAvatar, renderFilledByOption } from './AttributeActorOption';
import classes from './AttributeTable.module.css';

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
function cellInputContainer(rest: ReactNode) {
  return (children: ReactNode) => (
    <Box className={classes.cellControl}>
      {children}
      {rest}
    </Box>
  );
}

export const AttributeNameCell = memo(function AttributeNameCell({
  rowId,
  label,
  readOnly,
  error,
  changedElsewhere,
  registerRef,
  onUpdateRow,
}: {
  rowId: string;
  label: string;
  readOnly: boolean;
  error?: string;
  changedElsewhere: boolean;
  registerRef: (rowId: string, el: HTMLTextAreaElement | null) => void;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
}) {
  const refCallback = useCallback(
    (el: HTMLTextAreaElement | null) => registerRef(rowId, el),
    [rowId, registerRef],
  );

  return (
    <Box className={`${classes.cell} ${classes.cellName}`} role="cell">
      <Textarea
        ref={refCallback}
        aria-label={UI.attributeNameInput.name}
        placeholder="e.g. House tone"
        value={label}
        readOnly={readOnly}
        {...CELL_AUTOSIZE}
        error={error}
        onChange={(event) => onUpdateRow(rowId, { label: event.currentTarget.value })}
        variant="unstyled"
        inputContainer={cellInputContainer(
          <RestingCellText value={label} placeholder="e.g. House tone" field="name" strong />,
        )}
        classNames={{
          root: classes.cellInputRoot,
          input: `${classes.cellInput} ${classes.nameInput} ${TOUCH_INPUT.classNames.input}`,
        }}
      />
      {changedElsewhere ? (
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
  );
});

export const AttributeDescriptionCell = memo(function AttributeDescriptionCell({
  rowId,
  effectiveLabel,
  instruction,
  readOnly,
  onUpdateRow,
}: {
  rowId: string;
  effectiveLabel: string;
  instruction: string;
  readOnly: boolean;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
}) {
  return (
    <Box className={`${classes.cell} ${classes.cellDesc}`} role="cell">
      <Textarea
        label="Description"
        aria-label={UI.attributeDescriptionInput(effectiveLabel).name}
        placeholder="What it means, for the agents"
        value={instruction}
        readOnly={readOnly}
        {...CELL_AUTOSIZE}
        onChange={(event) => onUpdateRow(rowId, { instruction: event.currentTarget.value })}
        variant="unstyled"
        inputContainer={cellInputContainer(
          <RestingCellText
            value={instruction}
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
  );
});

export const AttributeValueCell = memo(function AttributeValueCell({
  rowId,
  effectiveLabel,
  value,
  kind,
  readOnly,
  autoFocusValue,
  registerRef,
  onUpdateRow,
  focusNextOrAdd,
}: {
  rowId: string;
  effectiveLabel: string;
  value: string;
  kind: FieldKind;
  readOnly: boolean;
  autoFocusValue: boolean;
  registerRef: (rowId: string, el: HTMLTextAreaElement | null) => void;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
  focusNextOrAdd: (rowId: string) => void;
}) {
  const refCallback = useCallback(
    (el: HTMLTextAreaElement | null) => registerRef(rowId, el),
    [rowId, registerRef],
  );

  return (
    <Box className={`${classes.cell} ${classes.cellVal}`} role="cell">
      <Textarea
        ref={refCallback}
        data-autofocus={autoFocusValue ? 'true' : undefined}
        label="Value"
        aria-label={UI.attributeValueInput(effectiveLabel).name}
        placeholder="Not set"
        value={value}
        readOnly={readOnly}
        {...CELL_AUTOSIZE}
        onChange={(event) => onUpdateRow(rowId, { value: event.currentTarget.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && kind !== 'lines') {
            event.preventDefault();
            focusNextOrAdd(rowId);
          }
        }}
        variant="unstyled"
        inputContainer={cellInputContainer(
          <RestingCellText value={value} placeholder="Not set" field="value" />,
        )}
        classNames={{
          root: classes.cellInputRoot,
          label: classes.stackedLabel,
          input: `${classes.cellInput} ${TOUCH_INPUT.classNames.input}`,
        }}
      />
    </Box>
  );
});

export const AttributeAskedWhenCell = memo(function AttributeAskedWhenCell({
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

export const AttributeFilledByCell = memo(function AttributeFilledByCell({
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

export const AttributeActionsCell = memo(function AttributeActionsCell({
  rowId,
  effectiveLabel,
  readOnly,
  onDuplicateRow,
  onRemoveRow,
}: {
  rowId: string;
  effectiveLabel: string;
  readOnly: boolean;
  onDuplicateRow: (rowId: string) => void;
  onRemoveRow: (rowId: string) => void;
}) {
  return (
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
          onClick={() => onDuplicateRow(rowId)}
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
          onClick={() => onRemoveRow(rowId)}
        >
          <TrashIcon size={16} />
        </IconAction>
      </Group>
    </Box>
  );
});

export const AttributeExpandedDetails = memo(function AttributeExpandedDetails({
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
