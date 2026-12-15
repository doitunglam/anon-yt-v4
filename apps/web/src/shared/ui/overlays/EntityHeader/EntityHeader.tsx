import type { ReactNode } from 'react';
import { Anchor, Avatar, Box, Button, Card, Group, Stack, Text, Tooltip } from '@mantine/core';
import { PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';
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
  /** The entity's name: used for the avatar initials and the default heading. */
  title: string;
  /** The profile's own heading element, when the page renders the name as a visible `<h1>`. */
  heading?: ReactNode;
  /** The one derived status of this entity (`RULE-entity-header`). */
  status?: EntityStatus;
  /**
   * A page-owned status element, for an entity whose status vocabulary is not the channel's
   * `Needs you / Producing / Ready / Setup` (a series plan's `No plan … Failed`). Rendered instead
   * of `EntityStatusBadge`, in the same place.
   */
  statusSlot?: ReactNode;
  /** The detail behind the status, such as a plan refusal on `Setup`. */
  statusDetail?: string | null;
  /** The category/meta line under the title (`CategoryText` items, `RULE-token-forms`). */
  metadata: ReactNode;
  /** The registry id of the metadata line, when a test locates it. */
  metadataTestId?: string;
  /** Read-only description rendered under the category/meta line. */
  description?: string;
  /** Bound long profile values and expose URLs as links. */
  boundedValues?: boolean;
  /** Entity-level custom fields shown as a definition list in the profile header. */
  fields?: ReadonlyArray<EntityHeaderField>;
  /** `data-testid` placed on each profile field item (`TID.profileFieldItem`). */
  fieldItemTestId?: string;
  /**
   * Profile content under the description, for an entity whose description needs its own control
   * (a move's faded `intent`, `REQ-playbook-ui-003.M1`).
   */
  body?: ReactNode;
  /**
   * The `Edit <entity>` label; opens `onEdit`. An entity with no editor (a Playbook move, whose
   * approved versions are immutable) leaves both out and shows no `Edit` button.
   */
  editLabel?: string;
  onEdit?: () => void;
  /**
   * The `Delete <entity>…` label of the header's one inline trash `IconAction` (D12). An entity
   * that cannot be deleted leaves the delete props out and shows no trash.
   */
  deleteLabel?: string;
  confirmDeleteLabel?: string;
  cancelDeleteLabel?: string;
  confirmDelete?: boolean;
  onDeleteClick?: () => void;
  onConfirmDelete?: () => void;
  onCancelDelete?: () => void;
  /**
   * Extra action controls shown beside `Edit <entity>` and the trash icon, for an entity whose
   * plan actions belong to its profile (`Approve plan`, `Rework plan`, …). Every one of them must
   * follow `writePending` like the shared actions do.
   */
  actions?: ReactNode;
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
 * Avatar tile (initials), the profile heading, one status element (the shared dot-form
 * `EntityStatusBadge`, or a page-owned `statusSlot` for another status vocabulary), category/meta
 * line, read-only description, read-only definition list of entity-level custom fields (`Not set ·
 * Add value` focuses that row in the edit modal), one visible `Edit <entity>` button, and one inline
 * trash `IconAction` named `Delete <entity>…` (D12: a single action is an icon, never a one-item
 * `Menu`). Activating it triggers the in-place `Confirm delete` + `Cancel` swap. A page whose actions
 * belong in the profile (a series' `Generate plan` / `Approve plan` / `Rework plan` / `Retry`) passes
 * them as `actions`, so every write control sits in one row and follows one pending lock.
 */
export function EntityHeader({
  title,
  heading,
  status,
  statusSlot,
  statusDetail,
  metadata,
  metadataTestId,
  description,
  body,
  boundedValues = false,
  fields = [],
  fieldItemTestId,
  editLabel,
  onEdit,
  deleteLabel,
  confirmDeleteLabel,
  cancelDeleteLabel,
  confirmDelete = false,
  onDeleteClick,
  onConfirmDelete,
  onCancelDelete,
  actions,
  writePending,
}: EntityHeaderProps): ReactNode {
  const touch = { mih: { base: 44, sm: 'auto' } } as const;
  const trimmedDescription = description?.trim() ?? '';
  const initials = entityInitials(title);

  return (
    <Card component="header" p={{ base: 'md', sm: 'lg' }}>
      <Box className={classes.profileGrid}>
        <Box className={classes.avatarCol}>
          <Avatar
            radius="lg"
            classNames={{ root: classes.avatar, placeholder: classes.avatarPlaceholder }}
            aria-hidden="true"
          >
            {initials}
          </Avatar>
        </Box>

        <Stack gap="xs" className={classes.identityCol}>
          {statusSlot ??
            (status ? <EntityStatusBadge status={status} detail={statusDetail} /> : null)}

          {heading}

          <Box data-testid={metadataTestId} className={classes.tabularNums}>
            {metadata}
          </Box>

          {trimmedDescription.length > 0 ? (
            boundedValues ? (
              <FadeClamp
                label="description"
                lines={2}
                size="md"
                maw="62ch"
                className={classes.wrapAnywhere}
              >
                {trimmedDescription}
              </FadeClamp>
            ) : (
              <Text size="md" maw="62ch" className={classes.wrapAnywhere}>
                {trimmedDescription}
              </Text>
            )
          ) : null}

          {body}
        </Stack>

        <Group className={classes.actionRow} gap="xs" wrap="wrap">
          {actions}
          {editLabel && onEdit ? (
            <Button
              variant="default"
              leftSection={<PencilSimpleIcon size={16} />}
              disabled={writePending}
              onClick={onEdit}
              className={classes.actionButton}
              {...touch}
            >
              {editLabel}
            </Button>
          ) : null}
          {!deleteLabel ? null : confirmDelete ? (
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
            <IconAction
              label={deleteLabel}
              variant="default"
              color="gray"
              disabled={writePending}
              onClick={onDeleteClick}
            >
              <TrashIcon size={18} />
            </IconAction>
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
                      boundedValues && /^https?:\/\//i.test(trimmedValue) ? (
                        <Tooltip
                          label={trimmedValue}
                          multiline
                          classNames={{ tooltip: classes.urlTooltip }}
                          w="min(90vw, 32rem)"
                          events={{ hover: true, focus: true, touch: true }}
                        >
                          <Anchor
                            href={trimmedValue}
                            size="sm"
                            truncate="end"
                            display="block"
                            className={classes.wrapAnywhere}
                          >
                            {trimmedValue}
                          </Anchor>
                        </Tooltip>
                      ) : boundedValues ? (
                        <FadeClamp
                          label={field.label}
                          lines={2}
                          size="sm"
                          className={classes.wrapAnywhere}
                        >
                          {trimmedValue}
                        </FadeClamp>
                      ) : (
                        <Text size="sm" className={classes.wrapAnywhere}>
                          {trimmedValue}
                        </Text>
                      )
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
                          className={classes.addValueButton}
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
