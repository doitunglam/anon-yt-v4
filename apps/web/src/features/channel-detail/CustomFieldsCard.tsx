import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconPencil } from '@tabler/icons-react';
import type { ChannelDetail } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { LEVEL_TABS } from './channelDetailLabels';
import { TOUCH } from './touch';

export interface CustomFieldsCardProps {
  channel: ChannelDetail;
  onOpenCustomFields: () => void;
}

/**
 * Card 4 of the detail page (design.md → Frontend): the defined custom fields per level, summarised.
 *
 * The definitions themselves are edited one layer down, in the Custom Fields `Modal` the button
 * opens; the card keeps the level counts so the owner sees the shape of the channel at a glance.
 */
export function CustomFieldsCard({ channel, onOpenCustomFields }: CustomFieldsCardProps) {
  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Title order={2} size="h4">
            {UI.customFieldsSectionHeading.name}
          </Title>
          <Button
            variant="default"
            leftSection={<IconPencil size={16} />}
            onClick={onOpenCustomFields}
            {...TOUCH}
          >
            {UI.editCustomFieldsButton.name}
          </Button>
        </Group>

        <Group gap="sm" wrap="wrap">
          {LEVEL_TABS.map((tab) => {
            const active = channel.fieldDefinitions.filter(
              (definition) => definition.level === tab.id && !definition.removed,
            );
            const removed = channel.fieldDefinitions.filter(
              (definition) => definition.level === tab.id && definition.removed,
            );
            return (
              <Group key={tab.id} gap={6} wrap="nowrap" align="center">
                <Text size="sm">{`${tab.label}: ${active.length}`}</Text>
                {removed.length > 0 ? (
                  <Badge variant="light" color="gray" radius="sm" tt="none" size="sm">
                    {`${removed.length} removed`}
                  </Badge>
                ) : null}
              </Group>
            );
          })}
        </Group>
      </Stack>
    </Card>
  );
}
