import { useEffect, useRef, type ReactNode } from 'react';
import { Box, Button, Code, Stack, Text } from '@mantine/core';
import { PlusIcon } from '@phosphor-icons/react';
import type { MoveUse, MoveVersionDetail } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { MOVE_USES_ANCHOR, canAddMoveUse, fillSummary } from '../../model/moveDetailModel';
import { BoundedList } from '../BoundedList';
import { DetailRow } from '../DetailRow';
import { DetailSection } from '../DetailSection';
import classes from './MoveUsesCard.module.css';

export interface MoveUsesCardProps {
  version: MoveVersionDetail;
  uses: ReadonlyArray<MoveUse>;
  writePending: boolean;
  onAddMoveUse: () => void;
  /** The use just created: its row takes focus once it renders (`REQ-playbook-ui-007.M2`). */
  focusUseId: string | null;
  onFocused: () => void;
}

/** Newest first, so a use the owner just recorded is the first row, never behind `Show more`. */
function newestFirst(uses: ReadonlyArray<MoveUse>): MoveUse[] {
  return [...uses].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function UseRow({ use }: { use: MoveUse }): ReactNode {
  return (
    <DetailRow
      testId={TID.moveUseRow}
      className={classes.row}
      detail={
        <Stack gap={4}>
          {use.fills.map((fill) => (
            <Text key={fill.slot} size="sm">
              <Code>{fill.slot}</Code> {fill.text}
            </Text>
          ))}
        </Stack>
      }
    >
      <Text
        component="span"
        size="sm"
        fw={600}
        truncate="end"
        className={classes.cell}
        data-use-id={use.id}
      >
        {use.cutRef}
      </Text>
      <Box className={classes.variant}>
        <Code>{use.variant}</Code>
      </Box>
      <Text component="span" size="sm" c="dimmed" truncate="end" className={classes.fills}>
        {fillSummary(use.fills)}
      </Text>
    </DetailRow>
  );
}

/**
 * `Move uses` at `#move-uses` (`REQ-playbook-ui-006.M3`, `M4`, `S3`).
 *
 * The cuts that pinned the selected version, as flat rows — cut ref, variant in `Code`, a one-line
 * fill summary that opens to every fill by click or `Enter` — never a card nested in this card
 * (`N2`). `Add move use` opens the dialog; it is offered on every version that is not rejected, and
 * no creation form ever sits on the page (`N3`).
 */
export function MoveUsesCard({
  version,
  uses,
  writePending,
  onAddMoveUse,
  focusUseId,
  onFocused,
}: MoveUsesCardProps): ReactNode {
  const listRef = useRef<HTMLDivElement | null>(null);
  const ordered = newestFirst(uses);

  // The created use takes focus once the refreshed list shows it (`REQ-playbook-ui-007.S2`).
  useEffect(() => {
    if (!focusUseId) return;
    const cell = Array.from(listRef.current?.querySelectorAll('[data-use-id]') ?? []).find(
      (element) => element.getAttribute('data-use-id') === focusUseId,
    );
    const toggle = cell?.closest('button');
    if (!toggle) return;
    toggle.focus();
    onFocused();
  }, [focusUseId, onFocused, uses]);

  return (
    <DetailSection
      title={UI.moveUsesSection.name}
      headingId="move-uses-heading"
      anchorId={MOVE_USES_ANCHOR}
      action={
        canAddMoveUse(version) ? (
          <Button
            type="button"
            variant="default"
            leftSection={<PlusIcon size={16} />}
            disabled={writePending}
            onClick={onAddMoveUse}
            mih={{ base: 44, sm: 'auto' }}
            className={classes.action}
          >
            {UI.addMoveUseButton.name}
          </Button>
        ) : null
      }
    >
      <Box ref={listRef}>
        {ordered.length === 0 ? (
          <Text size="sm" c="dimmed">
            No cut uses it yet
          </Text>
        ) : (
          <BoundedList
            key={version.id}
            items={ordered}
            renderItem={(use) => <UseRow key={use.id} use={use} />}
          />
        )}
      </Box>
    </DetailSection>
  );
}
