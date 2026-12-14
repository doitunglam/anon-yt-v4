import type { ReactNode } from 'react';
import { Box, Code, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import type { MoveBeat, MoveSlot, MoveVersionDetail } from '@aio/contract';
import { FadeClamp, InfoTip, TID, UI } from '../../../../shared/ui';
import { BoundedList } from '../BoundedList';
import { DetailSection } from '../DetailSection';
import classes from './MoveSpecCard.module.css';

export interface MoveSpecCardProps {
  version: MoveVersionDetail;
}

function Guidance({ label, text }: { label: string; text: string }): ReactNode {
  const trimmed = text.trim();
  return (
    <Box className={classes.guidance}>
      <Text component="h3" size="xs" c="dimmed" fw={600} className={classes.term}>
        {label}
      </Text>
      {trimmed.length > 0 ? (
        <FadeClamp label={label} lines={2} className={classes.wrapAnywhere}>
          {trimmed}
        </FadeClamp>
      ) : (
        <Text size="sm" c="dimmed">
          Not set
        </Text>
      )}
    </Box>
  );
}

function SlotRow({ slot }: { slot: MoveSlot }): ReactNode {
  return (
    <Box
      component="li"
      className={`${classes.row} ${classes.slotRow}`}
      data-testid={TID.moveSlotRow}
    >
      <Code className={classes.cellCode} data-truncate="end">
        {slot.name}
      </Code>
      <Text component="span" size="sm" c="dimmed" truncate="end">
        {slot.material}
      </Text>
      <Text component="span" size="sm" c="dimmed" className={`${classes.optional} ${classes.nums}`}>
        {slot.maxChars === null ? 'No limit' : `Max ${slot.maxChars}`}
      </Text>
      <Text component="span" size="sm" className={classes.end}>
        {slot.required ? 'Required' : 'Optional'}
      </Text>
    </Box>
  );
}

function BeatRow({ beat }: { beat: MoveBeat }): ReactNode {
  return (
    <Box
      component="li"
      className={`${classes.row} ${classes.beatRow}`}
      data-testid={TID.moveBeatRow}
    >
      <Code className={classes.cellCode} data-truncate="end">
        {beat.name}
      </Code>
      <Text component="span" size="sm" c="dimmed" truncate="end">
        {beat.anchor}
      </Text>
      <Text component="span" size="sm" c="dimmed" className={classes.optional}>
        {beat.timing}
      </Text>
      <Text component="span" size="sm" className={`${classes.end} ${classes.nums}`}>
        {`${beat.holdSec} s`}
      </Text>
    </Box>
  );
}

/**
 * `Specification` (`REQ-playbook-ui-006.M1`, `S1`).
 *
 * `Use when` and `Avoid when` fade after two lines and open on click or `Enter`; `Slots` (name in
 * `Code`, material, `maxChars`, required) and `Beats` (name in `Code`, anchor, timing, hold) are
 * flat rows on one shared grid each, bounded by `Show more` / `Show less` with no count. The
 * trailing optional column of each row hides below `sm`, so a row never wraps at 320px.
 */
export function MoveSpecCard({ version }: MoveSpecCardProps): ReactNode {
  return (
    <DetailSection
      title={UI.moveSpecSection.name}
      headingId="move-spec-heading"
      headingAside={
        <InfoTip
          subject="move specification"
          description="Slots are the material a cut fills in. Beats time how the move lands on screen."
        />
      }
    >
      <Stack gap="lg">
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <Guidance label="Use when" text={version.useWhen} />
          <Guidance label="Avoid when" text={version.avoidWhen} />
        </SimpleGrid>

        <Stack gap="xs">
          <Title order={3}>Slots</Title>
          {version.slots.length === 0 ? (
            <Text size="sm" c="dimmed">
              No slots
            </Text>
          ) : (
            <BoundedList
              key={version.id}
              items={version.slots}
              renderItem={(slot) => <SlotRow key={slot.name} slot={slot} />}
            />
          )}
        </Stack>

        <Stack gap="xs">
          <Title order={3}>Beats</Title>
          <BoundedList
            key={version.id}
            items={version.beats}
            renderItem={(beat) => <BeatRow key={beat.name} beat={beat} />}
          />
        </Stack>
      </Stack>
    </DetailSection>
  );
}
