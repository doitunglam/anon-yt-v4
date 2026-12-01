import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { fieldInputKey } from './channelDetailForm';
import { TOUCH, TOUCH_INPUT } from './touch';
import type { DescriptionEditor } from './useDescriptionEditor';

/** Summary rows shown before the list folds behind `Show N more` (`RULE-layers`: > 3 items). */
const SUMMARY_PREVIEW = 3;

export interface DescriptionCardProps {
  channel: ChannelDetail;
  writePending: boolean;
  editor: DescriptionEditor;
}

/** Active channel-level definitions, which the card shows a value for. */
function channelFields(channel: ChannelDetail): FieldDefinition[] {
  return channel.fieldDefinitions.filter(
    (definition) => definition.level === 'channel' && !definition.removed,
  );
}

/**
 * Card 5 of the detail page (design.md → Frontend): the channel's lean description, language, name
 * and its channel-level custom field values, editable in place.
 *
 * The editor stays inline in this card, not in an overlay, because `Changed elsewhere` must be
 * visible next to each input across refetches (`REQ-channel-019` M3). Each input is wrapped so a
 * test can read its badge beside its own label.
 *
 * The value summary stops at three rows and folds the rest behind an exact `Show N more`
 * (`REQ-channel-027` M6), so a channel with many fields never pushes the editor off the card.
 */
export function DescriptionCard({ channel, writePending, editor }: DescriptionCardProps) {
  const fields = channelFields(channel);
  const values = channel.channelFieldValues;
  const [summaryExpanded, summaryToggle] = useDisclosure(false);

  const summaryRows = fields
    .map((definition) => {
      const raw = values[definition.key];
      const value = Array.isArray(raw) ? raw.join(', ') : typeof raw === 'string' ? raw : '';
      return value.length > 0 ? { label: definition.label, value } : null;
    })
    .filter((row): row is { label: string; value: string } => row !== null);

  const visibleRows = summaryRows.slice(0, SUMMARY_PREVIEW);
  const collapsibleRows = summaryRows.slice(SUMMARY_PREVIEW);

  const summaryRow = (row: { label: string; value: string }) => (
    <Text key={row.label} size="sm">
      <Text span fw={600}>
        {row.label}:
      </Text>{' '}
      {row.value}
    </Text>
  );

  const changedElsewhereBadge = (key: string) =>
    editor.changedElsewhere(key) ? (
      <Badge
        variant="light"
        color="yellow"
        radius="sm"
        tt="none"
        data-testid={TID.changedElsewhereBadge}
      >
        Changed elsewhere
      </Badge>
    ) : null;

  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Stack gap="md">
        <Title order={2} size="h4">
          {UI.descriptionSectionHeading.name}
        </Title>

        {summaryRows.length > 0 ? (
          <Box
            data-testid={TID.channelSummaryBox}
            p="sm"
            style={{
              border: '1px solid var(--mantine-color-default-border)',
              borderRadius: 'var(--mantine-radius-sm)',
            }}
          >
            <Stack gap={4}>
              {visibleRows.map(summaryRow)}
              <Collapse expanded={summaryExpanded} keepMounted={false}>
                <Stack gap={4}>{collapsibleRows.map(summaryRow)}</Stack>
              </Collapse>
              {collapsibleRows.length > 0 ? (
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
              ) : null}
            </Stack>
          </Box>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void editor.save();
          }}
        >
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Stack gap={4} data-testid={TID.formFieldWrapper}>
                <TextInput
                  label={UI.channelDetailNameInput.name}
                  value={editor.draftOf('name')}
                  readOnly={writePending}
                  onChange={(event) => editor.setDraft('name', event.currentTarget.value)}
                  required
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                {changedElsewhereBadge('name')}
              </Stack>
              <Stack gap={4} data-testid={TID.formFieldWrapper}>
                <TextInput
                  label={UI.channelDetailLanguageInput.name}
                  value={editor.draftOf('language')}
                  readOnly={writePending}
                  onChange={(event) => editor.setDraft('language', event.currentTarget.value)}
                  required
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                {changedElsewhereBadge('language')}
              </Stack>
            </SimpleGrid>

            <Stack gap={4} data-testid={TID.formFieldWrapper}>
              <Textarea
                label={UI.channelDetailDescriptionInput.name}
                value={editor.draftOf('description')}
                readOnly={writePending}
                onChange={(event) => editor.setDraft('description', event.currentTarget.value)}
                rows={3}
                {...TOUCH}
                {...TOUCH_INPUT}
              />
              {changedElsewhereBadge('description')}
            </Stack>

            {fields.map((definition) => {
              const key = fieldInputKey(definition.key);
              return (
                <Stack key={definition.key} gap={4} data-testid={TID.formFieldWrapper}>
                  {definition.kind === 'lines' ? (
                    <Textarea
                      label={definition.label}
                      value={editor.draftOf(key)}
                      readOnly={writePending}
                      onChange={(event) => editor.setDraft(key, event.currentTarget.value)}
                      rows={3}
                      {...TOUCH}
                      {...TOUCH_INPUT}
                    />
                  ) : (
                    <TextInput
                      label={definition.label}
                      value={editor.draftOf(key)}
                      readOnly={writePending}
                      onChange={(event) => editor.setDraft(key, event.currentTarget.value)}
                      {...TOUCH}
                      {...TOUCH_INPUT}
                    />
                  )}
                  {changedElsewhereBadge(key)}
                </Stack>
              );
            })}

            <Group justify="flex-start">
              <Button type="submit" disabled={writePending} {...TOUCH}>
                {UI.saveDescriptionButton.name}
              </Button>
            </Group>
          </Stack>
        </form>
      </Stack>
    </Card>
  );
}

/** A channel that no longer exists is named, never shown as live (`REQ-channel-019` M9, N5). */
export function ChannelNotFoundAlert() {
  return (
    <Alert color="red" variant="light" data-testid={TID.channelNotFoundAlert}>
      Channel not found
    </Alert>
  );
}

/** The load failure that is not a missing channel: what failed and the server's reason. */
export function ChannelLoadErrorAlert({ reason }: { reason: string }) {
  return (
    <Alert color="red" variant="light" data-testid={TID.channelLoadErrorAlert}>
      Failed to load channel: {reason}
    </Alert>
  );
}
