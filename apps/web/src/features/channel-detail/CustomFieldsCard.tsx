import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconPencil } from '@tabler/icons-react';
import type { ChannelDetail, FieldDefinition, FieldLevel } from '@aio/contract';
import { BadgeButton } from '../../shared/ui/BadgeButton';
import { TID, UI } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import { LEVEL_TABS } from './channelDetailLabels';
import { TOUCH } from './touch';

export interface CustomFieldsCardProps {
  channel: ChannelDetail;
  onOpenCustomFields: () => void;
}

/** The active definitions of one level, which the level count counts and the popover names. */
function activeFields(channel: ChannelDetail, level: FieldLevel): FieldDefinition[] {
  return channel.fieldDefinitions.filter(
    (definition) => definition.level === level && !definition.removed,
  );
}

/**
 * Card 4 of the detail page (design.md → Frontend): the defined custom fields per level, summarised.
 *
 * The definitions themselves are edited one layer down, in the Custom Fields `Modal` the button
 * opens; the card keeps the level counts so the owner sees the shape of the channel at a glance.
 * A count that has fields behind it is a `BadgeButton` whose `Popover` names them
 * (`REQ-channel-027` M5); a level with no fields has nothing to disclose, so its count stays text.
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
            const active = activeFields(channel, tab.id);
            const removed = channel.fieldDefinitions.filter(
              (definition) => definition.level === tab.id && definition.removed,
            );
            const label = UI.customFieldLevelButton(tab.label, active.length).name;
            return (
              <Group key={tab.id} gap={6} wrap="nowrap" align="center">
                {active.length > 0 ? (
                  <BadgeButton
                    variant="light"
                    color="gray"
                    aria-label={label}
                    // The level count is a counter in prose (`Channel: 1`), so its digits take the
                    // app's one numeric token (`ui-checklist D6`); the badge's padding and touch
                    // floor are unchanged.
                    className={styles.tabularNums}
                    popover={{
                      content: (
                        <Stack gap={2}>
                          {active.map((definition) => (
                            <Text key={definition.key} size="sm">
                              {definition.label}
                            </Text>
                          ))}
                        </Stack>
                      ),
                      dropdownTestId: TID.customFieldLevelPopover,
                    }}
                  >
                    {label}
                  </BadgeButton>
                ) : (
                  <Text size="sm" className={styles.tabularNums}>
                    {label}
                  </Text>
                )}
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
