import type { ReactNode } from 'react';
import { Avatar, Box, Button, Card, Group, Menu, Stack, Text } from '@mantine/core';
import { IconDots, IconPencil, IconTrash } from '@tabler/icons-react';
import { EntityStatusBadge, type EntityStatus } from '../../status/EntityStatusBadge';
import { IconAction } from '../../primitives/IconAction';
import { InfoTip } from '../../primitives/InfoTip';
import { FadeClamp } from '../../primitives/FadeClamp';
import { UI } from '../../lib/test-ids';
import classes from './EntityHeader.module.css';

/** One entity-level custom field shown read-only in the profile header (`RULE-entity-profile`). */
export interface EntityHeaderField {
  key: string;
  label: string;
  description: string;
  value: string;
  onAddValue?: () => void;
}

export interface EntityHeaderProps {
  /** The entity's name: the page's one `<h1>`. */
  title: string;
  /** The one derived status of this entity (`RULE-entity-header`). */
  status: EntityStatus;
  /** The detail behind the status, such as a plan refusal on `Setup`. */
  statusDetail?: string | null;
  /** The category/meta line under the title (`CategoryText` items, `RULE-token-forms`). */
  metadata: ReactNode;
  /** The registry id of the metadata line, when a test locates it. */
  metadataTestId?: string;
  /** Read-only description rendered under the category/meta line. */
  description?: string;
  /** Entity-level custom fields shown as a definition list in the profile header. */
  fields?: ReadonlyArray<EntityHeaderField>;
  /** `data-testid` placed on each profile field item (`TID.profileFieldItem`). */
  fieldItemTestId?: string;
  /** The `Edit <entity>` label; opens `onEdit`. */
  editLabel: string;
  onEdit: () => void;
  /** Accessible label for the header `⋯` overflow menu button. */
  moreActionsLabel?: string;
  /** The `Delete <entity>…` label inside the `⋯` menu; swaps in place to confirm. */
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

/** Up to two uppercase initials for the entity's avatar tile (`REQ-channel-033` M1). */
export function entityInitials(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'CH';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return words
    .slice(0, 2)
    .map((word) => word[0]!)
    .join('')
    .toUpperCase();
}

/**
 * The profile header band of an entity detail page (`RULE-entity-header`, `RULE-entity-profile`,
 * docs/ui-guide.md §11 & §12.3).
 *
 * Avatar tile (initials), `<h1>`, one derived dot-form `EntityStatusBadge`, category/meta line,
 * read-only description, read-only definition list of entity-level custom fields (`Not set · Add
 * value` focuses that row in the edit modal), one visible `Edit <entity>` button, and a `⋯`
 * `Menu` holding `Delete <entity>…` (which triggers the in-place `Confirm delete` + `Cancel` swap).
 */
export function EntityHeader({
  title,
  status,
  statusDetail,
  metadata,
  metadataTestId,
  description,
  fields = [],
  fieldItemTestId,
  editLabel,
  onEdit,
  moreActionsLabel = 'More actions',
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
  const trimmedDescription = description?.trim() ?? '';

  return (
    <Card component="header" p={{ base: 'md', sm: 'lg' }}>
      <Box className={classes.profileGrid}>
        <Box className={classes.avatarCol}>
          <Avatar
            radius="lg"
            classNames={{ root: classes.avatar, placeholder: classes.avatarPlaceholder }}
            aria-hidden="true"
          >
            {entityInitials(title)}
          </Avatar>
        </Box>

        <Stack gap="xs" className={classes.identityCol}>
          <Group gap="sm" wrap="wrap" align="center" miw={0}>
            <EntityStatusBadge status={status} detail={statusDetail} />
          </Group>

          <Box data-testid={metadataTestId} className={classes.tabularNums}>
            {metadata}
          </Box>

          {trimmedDescription.length > 0 ? (
            <Text size="md" maw="62ch" className={classes.wrapAnywhere}>
              {trimmedDescription}
            </Text>
          ) : null}
        </Stack>

        <Group className={classes.actionRow} gap="xs" wrap="wrap">
          <Button
            variant="default"
            leftSection={<IconPencil size={16} />}
            disabled={writePending}
            onClick={onEdit}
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
            <Menu
              position="bottom-end"
              withinPortal
              closeDelay={0}
              transitionProps={{ exitDuration: 0 }}
            >
              <Menu.Target>
                <IconAction
                  label={moreActionsLabel}
                  tip="More actions"
                  variant="default"
                  color="gray"
                  disabled={writePending}
                >
                  <IconDots size={18} />
                </IconAction>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  color="red"
                  leftSection={<IconTrash size={16} />}
                  disabled={writePending}
                  onClick={onDeleteClick}
                >
                  {deleteLabel}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </Group>

        {fields.length > 0 ? (
          <Box component="dl" className={classes.facts}>
            {fields.map((field) => {
              const trimmedValue = field.value.trim();
              const infoCopy = field.description.trim() || 'No description yet.';
              return (
                <Box key={field.key} className={classes.fact} data-testid={fieldItemTestId}>
                  <Box component="dt" className={classes.factTerm}>
                    <Group gap={4} wrap="nowrap" align="center" miw={0}>
                      <FadeClamp
                        label={field.label}
                        lines={1}
                        size="xs"
                        c="dimmed"
                        miw={0}
                        flex={1}
                      >
                        <Text component="span" size="xs" c="dimmed" fw={500}>
                          {field.label}
                        </Text>
                      </FadeClamp>
                      <InfoTip subject={field.label} description={infoCopy} />
                    </Group>
                  </Box>
                  <Box component="dd" className={classes.factDesc}>
                    {trimmedValue.length > 0 ? (
                      <Text size="sm" className={classes.wrapAnywhere}>
                        {trimmedValue}
                      </Text>
                    ) : (
                      <Group gap={6} wrap="wrap" align="center">
                        <Text component="span" size="sm" c="dimmed">
                          Not set ·
                        </Text>
                        <Button
                          variant="subtle"
                          size="compact-sm"
                          color="cobalt"
                          px={4}
                          mih={{ base: 44, sm: 'auto' }}
                          miw={{ base: 44, sm: 'auto' }}
                          aria-label={UI.addFieldValueButton(field.label).name}
                          disabled={writePending}
                          onClick={field.onAddValue}
                        >
                          Add value
                        </Button>
                      </Group>
                    )}
                  </Box>
                </Box>
              );
            })}
          </Box>
        ) : null}
      </Box>
    </Card>
  );
}
