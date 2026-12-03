import type { ReactNode } from 'react';
import { Button, Card, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconPencil } from '@tabler/icons-react';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { ActorChip } from '../../../../shared/ui';
import { InfoTip } from '../../../../shared/ui';
import { TID, UI } from '../../../../shared/ui';
import { TOUCH } from '../../model/touch';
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
 * Shows the first three active fields in a Mantine `Table` (fixed layout, one set of column widths
 * shared by header and body, every cell left-aligned and vertically centred) and folds any extra rows
 * behind a `Show N more` / `Show less` toggle. Below `sm` the header is hidden and each row stacks as
 * a small card (field + actor, then when, then description). Editing happens in `EditFieldsModal` via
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
    <Table.Tr key={field.key} className={classes.row}>
      <Table.Td className={`${classes.cell} ${classes.cellField}`}>
        <Text size="sm" fw={600} className={classes.wrapAnywhere}>
          {field.label}
        </Text>
      </Table.Td>
      <Table.Td className={`${classes.cell} ${classes.cellWhen}`}>
        <Text size="sm" c="dimmed">
          {field.level === 'series' ? 'Series is created' : 'Episode is created'}
        </Text>
      </Table.Td>
      <Table.Td className={`${classes.cell} ${classes.cellActor}`}>
        <ActorChip actor={field.filledBy === 'ai' ? 'agent' : 'you'} />
      </Table.Td>
      <Table.Td className={`${classes.cell} ${classes.cellDesc}`}>
        <Text size="sm" c="dimmed" className={classes.wrapAnywhere}>
          {field.instruction.trim() || '—'}
        </Text>
      </Table.Td>
    </Table.Tr>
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
            <Table
              layout="fixed"
              verticalSpacing={10}
              horizontalSpacing={0}
              aria-label={UI.seriesEpisodeFieldsHeading.name}
              className={classes.table}
            >
              <Table.Thead className={classes.head}>
                <Table.Tr>
                  <Table.Th className={`${classes.headCell} ${classes.colField}`}>Field</Table.Th>
                  <Table.Th className={`${classes.headCell} ${classes.colWhen}`}>
                    Asked when a…
                  </Table.Th>
                  <Table.Th className={`${classes.headCell} ${classes.colActor}`}>
                    Filled by
                  </Table.Th>
                  <Table.Th className={classes.headCell}>Description</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody className={classes.body}>
                {visibleFields.map(renderRow)}
                {expanded ? collapsibleFields.map(renderRow) : null}
              </Table.Tbody>
            </Table>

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
