import type { ReactNode } from 'react';
import { Alert, Button, Card, Collapse, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import { TOUCH } from './touch';

/** Summary rows shown before the list folds behind `Show N more` (`RULE-layers`: > 3 items). */
const SUMMARY_PREVIEW = 3;

export interface DescriptionCardProps {
  channel: ChannelDetail;
}

/** Active channel-level definitions, whose values the card shows. */
function channelFields(channel: ChannelDetail): FieldDefinition[] {
  return channel.fieldDefinitions.filter(
    (definition) => definition.level === 'channel' && !definition.removed,
  );
}

/** The value of one field as one line of text: a `lines` field reads as its stored lines joined. */
function fieldValue(channel: ChannelDetail, definition: FieldDefinition): string {
  const raw = channel.channelFieldValues[definition.key];
  if (Array.isArray(raw)) return raw.join(', ');
  return typeof raw === 'string' ? raw : '';
}

/**
 * Card 5 of the detail page (`RULE-edit-in-modal`, REQ-channel-032 M1): the channel's identity in
 * read-only form — its lean description, its language, and its active channel-level field values.
 *
 * Nothing here is editable and nothing here is a form: every property is edited one layer down in
 * the `Edit channel` `Modal`, which the header's `Edit channel` button opens
 * (`REQ-channel-032` M1, N1). That keeps the page a scannable summary and gives the draft/server
 * rules of `REQ-channel-019` one place to live (ui-checklist G5).
 *
 * The value summary stops at three rows and folds the rest behind an exact `Show N more`
 * (`REQ-channel-027` M6), so a channel with many fields never pushes the card off the viewport.
 */
export function DescriptionCard({ channel }: DescriptionCardProps): ReactNode {
  const fields = channelFields(channel);
  const [summaryExpanded, summaryToggle] = useDisclosure(false);

  const summaryRows = fields
    .map((definition) => ({ label: definition.label, value: fieldValue(channel, definition) }))
    .filter((row) => row.value.length > 0);

  const visibleRows = summaryRows.slice(0, SUMMARY_PREVIEW);
  const collapsibleRows = summaryRows.slice(SUMMARY_PREVIEW);

  const summaryRow = (row: { label: string; value: string }) => (
    <Text key={row.label} size="sm" className={styles.wrapAnywhere}>
      <Text span fw={600}>
        {row.label}
      </Text>
      {`: ${row.value}`}
    </Text>
  );

  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Stack gap="md">
        <Title order={2} size="h4">
          {UI.descriptionSectionHeading.name}
        </Title>

        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            Description
          </Text>
          {/*
            A description may be one unbroken run (a pasted URL), so it wraps inside the card
            instead of widening it and clipping at 320px (`RULE-responsive`, ui-checklist B3).
          */}
          <Text size="sm" className={styles.wrapAnywhere}>
            {channel.description}
          </Text>
        </Stack>

        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            Language
          </Text>
          <Text size="sm" className={styles.wrapAnywhere}>
            {channel.language}
          </Text>
        </Stack>

        {summaryRows.length > 0 ? (
          <Paper
            data-testid={TID.channelSummaryBox}
            p="sm"
            bd="1px solid var(--mantine-color-default-border)"
            bdrs="sm"
          >
            <Stack gap={4}>
              {visibleRows.map(summaryRow)}
              <Collapse expanded={summaryExpanded} keepMounted={false}>
                <Stack gap={4}>{collapsibleRows.map(summaryRow)}</Stack>
              </Collapse>
              {/*
                The toggle stays the width of its own label instead of stretching across the
                summary box, matching the `Show N more` control in `Custom fields`.
              */}
              {collapsibleRows.length > 0 ? (
                <Group justify="flex-start">
                  <Button
                    variant="subtle"
                    size="compact-sm"
                    onClick={summaryToggle.toggle}
                    {...TOUCH}
                  >
                    {summaryExpanded
                      ? UI.showLessFieldsButton.name
                      : UI.showMoreSummaryButton(collapsibleRows.length).name}
                  </Button>
                </Group>
              ) : null}
            </Stack>
          </Paper>
        ) : null}
      </Stack>
    </Card>
  );
}

/** A channel that no longer exists is named, never shown as live (`REQ-channel-019` M9, N5). */
export function ChannelNotFoundAlert(): ReactNode {
  return (
    <Alert color="red" variant="light" data-testid={TID.channelNotFoundAlert}>
      Channel not found
    </Alert>
  );
}

/** The load failure that is not a missing channel: what failed and the server's reason. */
export function ChannelLoadErrorAlert({ reason }: { reason: string }): ReactNode {
  return (
    <Alert color="red" variant="light" data-testid={TID.channelLoadErrorAlert}>
      Failed to load channel: {reason}
    </Alert>
  );
}
