import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import type { ChannelDetail } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import { plural } from './channelDetailLabels';

export interface ChannelHeaderCardProps {
  channel: ChannelDetail;
  writePending: boolean;
  confirmDelete: boolean;
  onDeleteClick: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

/**
 * Card 1 of the detail page (design.md → Frontend): the channel's identity, its niche and readiness
 * badges, and the Stage 1 delete flow.
 *
 * Delete confirms in place — `Delete channel` swaps to an immediately clickable `Confirm delete`
 * beside `Cancel` — with no confirmation modal, no timer lock and no Undo (RULE-layers, ui-checklist
 * C3).
 */
export function ChannelHeaderCard({
  channel,
  writePending,
  confirmDelete,
  onDeleteClick,
  onConfirmDelete,
  onCancelDelete,
}: ChannelHeaderCardProps) {
  const ready = channel.planValidation.valid;

  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <Stack gap="xs" miw={0} style={{ flex: 1 }}>
          <Group gap="sm" wrap="wrap" align="center" miw={0}>
            <Title order={1} size="h2" className={styles.wrapAnywhere} data-testid="channel-title">
              {channel.name}
            </Title>
            <Badge variant="light" color="gray" radius="sm">
              {channel.niche}
            </Badge>
            <Badge
              variant="light"
              color={ready ? 'teal' : 'red'}
              radius="sm"
              data-testid={TID.statusBadge}
              data-status={ready ? 'completed' : 'failed'}
            >
              {ready ? 'Ready' : (channel.planValidation.refusal ?? 'Incomplete plan')}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed" data-testid={TID.channelHeaderMeta}>
            {channel.language} · {plural(channel.outputPlan.types.length, 'output')}
          </Text>
        </Stack>

        <Group gap="sm" wrap="wrap">
          {confirmDelete ? (
            <>
              <Button
                variant="filled"
                color="red"
                mih={{ base: 44, sm: 'auto' }}
                disabled={writePending}
                onClick={onConfirmDelete}
              >
                {UI.confirmDeleteButton.name}
              </Button>
              <Button
                variant="default"
                mih={{ base: 44, sm: 'auto' }}
                disabled={writePending}
                onClick={onCancelDelete}
              >
                {UI.cancelDeleteButton.name}
              </Button>
            </>
          ) : (
            <Button
              variant="default"
              color="red"
              leftSection={<IconTrash size={16} />}
              mih={{ base: 44, sm: 'auto' }}
              disabled={writePending}
              onClick={onDeleteClick}
            >
              {UI.deleteChannelButton.name}
            </Button>
          )}
        </Group>
      </Group>
    </Card>
  );
}
