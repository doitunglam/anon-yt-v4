import type { ReactNode } from 'react';
import { Box, Button, Card, Collapse, Group, Stack, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconPencil } from '@tabler/icons-react';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { ActorChip } from '../../shared/ui/ActorChip';
import { InfoTip } from '../../shared/ui/InfoTip';
import { TID, UI } from '../../shared/ui/test-ids';
import { TOUCH } from './touch';
import classes from './SeriesEpisodeFieldsCard.module.css';

const PREVIEW_LIMIT = 3;

export interface SeriesEpisodeFieldsCardProps {
  channel: ChannelDetail;
  writePending: boolean;
  onEditFields: () => void;
}

function seriesEpisodeFields(channel: ChannelDetail): FieldDefinition[] {
  return channel.fieldDefinitions.filter(
    (definition) =>
      (definition.level === 'series' || definition.level === 'episode') && !definition.removed,
  );
}

/**
 * Read-only summary card for series- and episode-level custom fields (`REQ-channel-034`,
 * `REQ-channel-027` M6, `RULE-token-forms`).
 *
 * Shows the first three active fields in a clean scannable table and folds any extra rows behind a
 * `Collapse` toggle (`Show N more` / `Show less`). Editing happens in `EditFieldsModal` via
 * `Edit fields`.
 */
export function SeriesEpisodeFieldsCard({
  channel,
  writePending,
  onEditFields,
}: SeriesEpisodeFieldsCardProps): ReactNode {
  const fields = seriesEpisodeFields(channel);
  const [expanded, expandedToggle] = useDisclosure(false);

  const visibleFields = fields.slice(0, PREVIEW_LIMIT);
  const collapsibleFields = fields.slice(PREVIEW_LIMIT);

  const renderRow = (field: FieldDefinition) => (
    <Box key={field.key} role="row" className={classes.row}>
      <Box role="cell" className={`${classes.cell} ${classes.cellField}`}>
        <Text size="sm" fw={600} className={classes.wrapAnywhere}>
          {field.label}
        </Text>
      </Box>
      <Box role="cell" className={`${classes.cell} ${classes.cellWhen}`}>
        <Text size="sm" c="dimmed">
          {field.level === 'series' ? 'Series is created' : 'Episode is created'}
        </Text>
      </Box>
      <Box role="cell" className={`${classes.cell} ${classes.cellActor}`}>
        <ActorChip actor={field.filledBy === 'ai' ? 'agent' : 'you'} />
      </Box>
      <Box role="cell" className={`${classes.cell} ${classes.cellDesc}`}>
        <Text size="sm" c="dimmed" className={classes.wrapAnywhere}>
          {field.instruction.trim() || '—'}
        </Text>
      </Box>
    </Box>
  );

  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Stack gap="md">
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Group gap="xs" align="center" wrap="nowrap" miw={0}>
            <Title order={2}>{UI.seriesEpisodeFieldsHeading.name}</Title>
            <InfoTip
              subject="these fields"
              description="Fields filled when a series or an episode is created. Channel fields live at the top of this page."
            />
          </Group>
          <Button
            variant="default"
            leftSection={<IconPencil size={16} />}
            disabled={writePending}
            onClick={onEditFields}
            {...TOUCH}
          >
            {UI.editSeriesEpisodeFieldsButton.name}
          </Button>
        </Group>

        {fields.length === 0 ? (
          <Text size="sm" c="dimmed">
            No series or episode fields
          </Text>
        ) : (
          <Stack gap="xs">
            <Box role="table" aria-label={UI.seriesEpisodeFieldsHeading.name}>
              <Box role="row" className={classes.head}>
                <Box role="columnheader" className={classes.headCell}>
                  <Text component="span" size="xs" fw={500} c="dimmed">
                    Field
                  </Text>
                </Box>
                <Box role="columnheader" className={classes.headCell}>
                  <Text component="span" size="xs" fw={500} c="dimmed">
                    Asked when a…
                  </Text>
                </Box>
                <Box role="columnheader" className={classes.headCell}>
                  <Text component="span" size="xs" fw={500} c="dimmed">
                    Filled by
                  </Text>
                </Box>
                <Box role="columnheader" className={classes.headCell}>
                  <Text component="span" size="xs" fw={500} c="dimmed">
                    Description
                  </Text>
                </Box>
              </Box>

              {visibleFields.map(renderRow)}

              {collapsibleFields.length > 0 ? (
                <Collapse expanded={expanded} keepMounted={false} transitionDuration={0}>
                  {collapsibleFields.map(renderRow)}
                </Collapse>
              ) : null}
            </Box>

            {collapsibleFields.length > 0 ? (
              <Group justify="flex-start">
                <Button
                  variant="subtle"
                  size="compact-sm"
                  onClick={expandedToggle.toggle}
                  {...TOUCH}
                >
                  {expanded
                    ? UI.showLessFieldsButton.name
                    : UI.showMoreFieldsButton(collapsibleFields.length).name}
                </Button>
              </Group>
            ) : null}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
