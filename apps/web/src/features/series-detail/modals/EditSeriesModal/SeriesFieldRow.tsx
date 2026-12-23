import type { ReactNode } from 'react';
import { Box, Group, Text, Textarea } from '@mantine/core';
import { ActorChip, isProseFieldKey, TID, UI } from '../../../../shared/ui';
import type { SeriesFieldRow as SeriesFieldRowModel } from '../../model/seriesDetailModel';
import classes from './EditSeriesModal.module.css';

export interface SeriesFieldRowProps {
  row: SeriesFieldRowModel;
  value: string;
  readOnly: boolean;
  /** This row is the editor's one expanded row (`REQ-series-ui-008.S3`). */
  expanded: boolean;
  /** Below `sm` the name sits above its value (`REQ-series-ui-004.S3`). */
  stacked: boolean;
  dirty: boolean;
  /** The dialog opened for this row (`Add value`): the focus trap focuses it on mount. */
  autoFocus?: boolean;
  onFocus: () => void;
  onChange: (value: string) => void;
  registerValue: (node: HTMLTextAreaElement | null) => void;
}

/**
 * The resting value line (D10): a real text element, not the control, so every engine paints the
 * ellipsis (a `<textarea>`'s `text-overflow` is non-standard and paints nothing in Chrome).
 */
function RestingValue({ value }: { value: string }): ReactNode {
  const empty = value.trim().length === 0;
  return (
    <Text
      component="span"
      size="sm"
      truncate
      aria-hidden
      data-testid={TID.attributeCellText}
      data-field="value"
      data-empty={empty ? 'true' : undefined}
      className={classes.restingValue}
      c={empty ? 'var(--mantine-color-placeholder)' : undefined}
    >
      {empty ? 'Not set' : value}
    </Text>
  );
}

/**
 * One series field of `Edit series` (`REQ-series-ui-004` S3/S4/S6, `REQ-series-ui-008.S3`).
 *
 * At rest the row is one line: the name, its icon-only actor marker and the value share the row's
 * line box, and a long value ellipsizes. Clicking or focusing the value expands that row — the only
 * expanded row — so the full value wraps and the cells align to the top; leaving it returns the row
 * to rest. Below `sm` the name stacks above the value and the row reports `data-layout="stacked"`.
 */
export function SeriesFieldRow({
  row,
  value,
  readOnly,
  expanded,
  stacked,
  dirty,
  autoFocus = false,
  onFocus,
  onChange,
  registerValue,
}: SeriesFieldRowProps): ReactNode {
  return (
    <Box
      role="row"
      className={classes.row}
      data-testid={TID.seriesFieldRow}
      data-expanded={expanded ? 'true' : 'false'}
      data-layout={stacked ? 'stacked' : 'inline'}
      data-dirty={dirty ? 'true' : undefined}
    >
      <Box role="cell" className={classes.nameCell}>
        <Group gap="xs" align="center" wrap="nowrap" miw={0}>
          <Text component="span" size="sm" fw={600} truncate className={classes.label}>
            {row.label}
          </Text>
          <ActorChip actor={row.filledBy === 'ai' ? 'agent' : 'you'} />
        </Group>
      </Box>

      <Box role="cell" className={classes.valueCell}>
        <Box className={classes.valueBox}>
          <Textarea
            ref={registerValue}
            aria-label={UI.attributeValueInput(row.label).name}
            data-autofocus={autoFocus ? true : undefined}
            value={value}
            readOnly={readOnly}
            autosize
            minRows={1}
            variant="unstyled"
            spellCheck={isProseFieldKey(row.key) ? undefined : false}
            onChange={(event) => onChange(event.currentTarget.value)}
            onFocus={onFocus}
            classNames={{ input: `${classes.valueInput} ${dirty ? classes.valueDirty : ''}` }}
          />
          {!expanded ? <RestingValue value={value} /> : null}
        </Box>
      </Box>
    </Box>
  );
}
