import { useId, type MouseEvent, type ReactNode } from 'react';
import { Box, Button, Card, Flex, Group, Text, rem } from '@mantine/core';
import type { Job } from '@aio/contract';
import { ClickableCard, StatusBadge, formatAgo, jobTitle } from '../../../../shared/ui';
import { actionPage, jobPageHref } from '../../model/jobGroups';

export interface JobRowProps {
  job: Job;
  /** A run that needs the owner offers one button to act; any other row opens its job page. */
  needsYou?: boolean;
  /** The time the row's age is counted from. */
  now: number;
  onOpen: (href: string) => void;
}

const TITLE_LINE = 'calc(var(--mantine-font-size-sm) * var(--mantine-line-height-sm))';
const SUBJECT_LINE = 'calc(var(--mantine-font-size-xs) * var(--mantine-line-height-xs))';
/**
 * Below `sm` a link holding only the title keeps its 44px target: the room is split above and below
 * the title, and the same amount is taken back as margin so it leaves no gap in the card.
 */
const LONE_TITLE_ROOM = `calc((${rem(44)} - ${TITLE_LINE}) / 2)`;

/** One run: what it is and what it is for, its channel and series, status and age. */
export function JobRow({ job, needsYou = false, now, onOpen }: JobRowProps): ReactNode {
  const titleId = useId();
  const title = jobTitle(job);
  const subject = [job.channelName, job.seriesTitle].filter(Boolean).join(' · ');
  const href = jobPageHref(job.runId);
  const action = actionPage(job);

  const text = (
    <>
      <Text component="span" id={titleId} fw={600} size="sm" display="block" truncate>
        {title}
      </Text>
      {subject ? (
        <Text component="span" size="xs" c="dimmed" display="block" truncate>
          {subject}
        </Text>
      ) : null}
    </>
  );

  const body = (
    <Flex
      direction={{ base: 'column', sm: 'row' }}
      align={{ base: 'stretch', sm: 'center' }}
      gap="xs"
      // From `sm` up a row with a lone title is as tall as a named one, so the title sits level
      // with the status and the list does not move when names change (RULE-row-rhythm).
      mih={subject ? undefined : { sm: `calc(${TITLE_LINE} + ${SUBJECT_LINE})` }}
    >
      <Box flex={{ sm: 1 }} miw={0}>
        {needsYou ? (
          text
        ) : (
          // All of the text is the link's target, so its touch height adds no gap between lines.
          <ClickableCard.Trigger
            component="a"
            href={href}
            aria-labelledby={titleId}
            display="block"
            maw="100%"
            py={subject ? undefined : { base: LONE_TITLE_ROOM, sm: 0 }}
            my={subject ? undefined : { base: `calc(-1 * ${LONE_TITLE_ROOM})`, sm: 0 }}
            onClick={(event: MouseEvent) => {
              // A modified click keeps the browser's own behaviour (open in a new tab).
              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                return;
              }
              event.preventDefault();
              onOpen(href);
            }}
          >
            {text}
          </ClickableCard.Trigger>
        )}
      </Box>
      <Group justify="space-between" gap="sm" wrap="wrap">
        <Group gap="sm" wrap="nowrap">
          <StatusBadge status={job.status} />
          <Text size="xs" c="dimmed">
            {formatAgo(job.updatedAt, now)}
          </Text>
        </Group>
        {needsYou ? (
          <Button
            variant="default"
            mih={{ base: 44, sm: 'auto' }}
            aria-describedby={titleId}
            onClick={() => onOpen(action.href)}
          >
            {action.label}
          </Button>
        ) : null}
      </Group>
    </Flex>
  );

  return needsYou ? (
    <Card component="article" aria-label={title} padding="md">
      {body}
    </Card>
  ) : (
    <ClickableCard component="article" aria-label={title} padding="md">
      {body}
    </ClickableCard>
  );
}
