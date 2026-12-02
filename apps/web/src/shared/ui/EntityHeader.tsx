import type { ReactNode } from 'react';
import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconPencil, IconTrash } from '@tabler/icons-react';
import { EntityStatusBadge, type EntityStatus } from './EntityStatusBadge';
import classes from './EntityHeader.module.css';

export interface EntityHeaderProps {
  /** The entity's name: the page's one `<h1>`. */
  title: string;
  /** The entity type the page is about (`finance`, `series`, `episode`), as a trailing `Badge`. */
  typeLabel: string;
  /** The one derived status of this entity (`RULE-entity-header`). */
  status: EntityStatus;
  /** The detail behind the status, such as a plan refusal on `Setup`. */
  statusDetail?: string | null;
  /** The metadata line under the title (`English · 14 outputs`). */
  metadata: ReactNode;
  /** The registry id of the metadata line, when a test locates it. */
  metadataTestId?: string;
  /** The `Edit <entity>` label; opens `onEdit`. */
  editLabel: string;
  onEdit: () => void;
  /** The `Delete <entity>` label; swaps in place to `confirmDeleteLabel` + `cancelDeleteLabel`. */
  deleteLabel: string;
  confirmDeleteLabel: string;
  cancelDeleteLabel: string;
  confirmDelete: boolean;
  onDeleteClick: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  /** True while a write from this page is in flight: every write control is disabled. */
  writePending: boolean;
}

/**
 * The header band of an entity detail page (`RULE-entity-header`, docs/ui-guide.md §11).
 *
 * One `<h1>`, the type badge, exactly one derived `EntityStatusBadge`, the metadata line, and the
 * entity actions. It is the same component for every entity type, so a series or an episode page
 * gets the header the channel page has with only its labels and status vocabulary passed in.
 *
 * Delete confirms in place — `Delete <entity>` swaps to an immediately clickable `Confirm delete`
 * beside `Cancel`, never a confirmation `Modal` (ui-checklist C3) — and edit opens the page's
 * `Modal` one layer down (`RULE-edit-in-modal`). Every action is disabled while a write is pending
 * (`REQ-channel-018` M1) and takes the 44px touch floor below `sm` (`RULE-responsive`).
 */
export function EntityHeader({
  title,
  typeLabel,
  status,
  statusDetail,
  metadata,
  metadataTestId,
  editLabel,
  onEdit,
  deleteLabel,
  confirmDeleteLabel,
  cancelDeleteLabel,
  confirmDelete,
  onDeleteClick,
  onConfirmDelete,
  onCancelDelete,
  writePending,
}: EntityHeaderProps): ReactNode {
  const touch = { mih: { base: 44, sm: 'auto' } } as const;

  return (
    <Card component="header">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <Stack gap="xs" miw={0} w={{ base: '100%', sm: 'auto' }} flex={1}>
          <Group gap="sm" wrap="wrap" align="center" miw={0}>
            <Title order={1} size="h2" className={classes.wrapAnywhere}>
              {title}
            </Title>
            <Badge variant="light" color="gray" radius="sm" tt="none">
              {typeLabel}
            </Badge>
            <EntityStatusBadge status={status} detail={statusDetail} />
          </Group>
          <Text size="xs" c="dimmed" data-testid={metadataTestId} className={classes.tabularNums}>
            {metadata}
          </Text>
        </Stack>

        <Group
          // Below `sm` the actions sit on their own full-width row under the title, so they start at
          // the same left edge as the title and share one wrapping row instead of hugging the right
          // edge in two ragged columns (ui-checklist B4, G1). From `sm` up they trail the title.
          className={classes.actionRow}
          gap="sm"
          wrap="wrap"
          w={{ base: '100%', sm: 'auto' }}
        >
          <Button
            variant="default"
            leftSection={<IconPencil size={16} />}
            disabled={writePending}
            onClick={onEdit}
            // Two named actions share a 375px row, so below `sm` they take the tighter horizontal
            // padding the card's own density uses; the 44px touch floor (`touch`) is unchanged.
            className={classes.actionButton}
            {...touch}
          >
            {editLabel}
          </Button>
          {confirmDelete ? (
            <>
              <Button
                variant="filled"
                color="red"
                disabled={writePending}
                onClick={onConfirmDelete}
                className={classes.actionButton}
                {...touch}
              >
                {confirmDeleteLabel}
              </Button>
              <Button
                variant="default"
                disabled={writePending}
                onClick={onCancelDelete}
                className={classes.actionButton}
                {...touch}
              >
                {cancelDeleteLabel}
              </Button>
            </>
          ) : (
            <Button
              variant="default"
              color="red"
              leftSection={<IconTrash size={16} />}
              disabled={writePending}
              onClick={onDeleteClick}
              className={classes.actionButton}
              {...touch}
            >
              {deleteLabel}
            </Button>
          )}
        </Group>
      </Group>
    </Card>
  );
}
