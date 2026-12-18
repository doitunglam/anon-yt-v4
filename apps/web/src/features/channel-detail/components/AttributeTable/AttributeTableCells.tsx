import { memo, useCallback, type ReactNode } from 'react';
import { Badge, Box, Text, Textarea } from '@mantine/core';
import type { FieldKind } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import type { AttributeRowDraft } from '../../model/attributeTableModel';
import { TOUCH_INPUT } from '../../model/touch';
import classes from './AttributeTable.module.css';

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
  expanded: _expanded,
  readOnly,
  error,
  changedElsewhere,
  registerRef,
  onUpdateRow,
}: {
  rowId: string;
  label: string;
  expanded: boolean;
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
  expanded: _expanded,
  readOnly,
  onUpdateRow,
}: {
  rowId: string;
  effectiveLabel: string;
  instruction: string;
  expanded: boolean;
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
  expanded: _expanded,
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
  expanded: boolean;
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
