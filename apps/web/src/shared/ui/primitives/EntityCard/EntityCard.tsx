import type { ReactNode } from 'react';
import {
  Avatar,
  Box,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { PlusIcon } from '@phosphor-icons/react';
import { ClickableCard } from '../ClickableCard';
import { FadeClamp } from '../FadeClamp';
import classes from './EntityCard.module.css';

export interface EntityCardProps {
  title: string;
  /** Up to two letters for the avatar tile. */
  initials: string;
  /** The entity's one status pill, on the title's line. */
  status: ReactNode;
  description?: string | null;
  /** `CategoryText` items under the description. */
  meta?: ReactNode;
  /** The detail route; the title is then a real link. Without it the title is a button. */
  href?: string;
  onOpen?: () => void;
  testId: string;
  descriptionTestId?: string;
  metaTestId?: string;
}

/**
 * One entity in a list page's grid (`RULE-entity-list`, REQ-channel-027.S2, REQ-series-ui-001.S1).
 *
 * Channels and Series are the same kind of page, so both render this card: avatar tile, title with
 * the status pill on its first line, a faded two-line description and one quiet meta line. The whole
 * card answers the pointer and its title is the one control.
 */
export function EntityCard({
  title,
  initials,
  status,
  description,
  meta,
  href,
  onOpen,
  testId,
  descriptionTestId,
  metaTestId,
}: EntityCardProps): ReactNode {
  const triggerProps = {
    fw: 650,
    fz: 'lg',
    miw: { base: 44, sm: 'auto' },
    maw: '100%',
    className: classes.nameLabel,
  } as const;

  return (
    <ClickableCard component="article" data-testid={testId} className={classes.card}>
      <Group align="flex-start" wrap="nowrap" gap="md" miw={0}>
        <Avatar
          size={48}
          radius="md"
          classNames={{ root: classes.avatar, placeholder: classes.avatarPlaceholder }}
          aria-hidden
        >
          {initials}
        </Avatar>

        <Stack gap={4} miw={0} flex={1}>
          {/* The status pill keeps a fixed trailing column: a long name wraps beside it, never pushes it under. */}
          <Group
            justify="space-between"
            align="flex-start"
            wrap="nowrap"
            gap={4}
            miw={0}
            className={classes.titleRow}
          >
            {href ? (
              <ClickableCard.Trigger
                component="a"
                href={href}
                {...triggerProps}
                onClick={(event) => {
                  if (!onOpen) return;
                  event.preventDefault();
                  onOpen();
                }}
              >
                {title}
              </ClickableCard.Trigger>
            ) : (
              <ClickableCard.Trigger {...triggerProps} onClick={onOpen}>
                {title}
              </ClickableCard.Trigger>
            )}
            <Box className={classes.statusCell}>{status}</Box>
          </Group>

          {description ? (
            <ClickableCard.Layer data-testid={descriptionTestId}>
              <FadeClamp label="description" lines={2} c="dimmed">
                {description}
              </FadeClamp>
            </ClickableCard.Layer>
          ) : null}

          {meta ? (
            <Group gap="md" wrap="wrap" align="center" mt="xs" data-testid={metaTestId}>
              {meta}
            </Group>
          ) : null}
        </Stack>
      </Group>
    </ClickableCard>
  );
}

export interface EntityCardGridProps {
  /** The create action's label, repeated on the grid's last, dashed card (`New channel`). */
  newLabel: string;
  onNew: () => void;
  children: ReactNode;
}

/** The one- or two-column grid of entity cards, ending with the dashed create card. */
export function EntityCardGrid({ newLabel, onNew, children }: EntityCardGridProps): ReactNode {
  return (
    <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
      {children}
      <UnstyledButton
        type="button"
        className={`mantine-focus-auto ${classes.newCard}`}
        onClick={onNew}
      >
        <PlusIcon size={18} aria-hidden />
        <Text component="span" size="sm" fw={600}>
          {newLabel}
        </Text>
      </UnstyledButton>
    </SimpleGrid>
  );
}

export interface EntityListEmptyProps {
  /** `No channels yet`. */
  message: string;
  newLabel: string;
  onNew: () => void;
  testId: string;
}

/** An entity list with nothing in it: one line and the create action. */
export function EntityListEmpty({
  message,
  newLabel,
  onNew,
  testId,
}: EntityListEmptyProps): ReactNode {
  return (
    <Paper withBorder p="lg" data-testid={testId}>
      <Stack align="center" gap="sm">
        <Text size="sm" c="dimmed">
          {message}
        </Text>
        <Button
          variant="light"
          leftSection={<PlusIcon size={16} />}
          mih={{ base: 44, sm: 'auto' }}
          onClick={onNew}
        >
          {newLabel}
        </Button>
      </Stack>
    </Paper>
  );
}

export interface EntityListLoadingProps {
  /** `Loading channels…`. */
  label: string;
  testId: string;
}

/** The entity grid while its first read is in flight. */
export function EntityListLoading({ label, testId }: EntityListLoadingProps): ReactNode {
  return (
    <Stack gap="sm" data-testid={testId}>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        {[0, 1].map((index) => (
          <Stack key={index} gap="xs">
            <Skeleton height={24} width="60%" radius="sm" />
            <Skeleton height={16} radius="sm" />
            <Skeleton height={12} width="80%" radius="sm" />
          </Stack>
        ))}
      </SimpleGrid>
    </Stack>
  );
}
