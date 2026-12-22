import { Group, Text, Timeline } from '@mantine/core';
import {
  CheckIcon,
  CircleIcon,
  HandPalmIcon,
  WrenchIcon,
  XIcon,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import type { AgentEvent } from '@aio/contract';
import { formatTime } from '../../../../shared/ui';
import classes from './EventTimeline.module.css';

/** `series.plan.draft` → `Draft`: the step's own word, without its graph's internal path. */
function stepTitle(node: string): string {
  const word = node.split('.').at(-1)!.replaceAll(/[_-]+/g, ' ').trim();
  return word ? word[0]!.toUpperCase() + word.slice(1) : 'Step';
}

/** The event in the owner's words (`RULE-human-titles`), never the raw type. */
function eventTitle(event: AgentEvent): string {
  switch (event.type) {
    case 'queued':
      return 'Queued';
    case 'running':
      return 'Started';
    case 'step':
      return stepTitle(event.node);
    case 'tool.call':
      return 'Tool call';
    case 'tool.result':
      return event.ok ? 'Tool result' : 'Tool failed';
    case 'message.delta':
      return 'Reply';
    case 'awaiting_approval':
      return 'Awaiting approval';
    case 'resumed':
      return event.approved ? 'Approved' : 'Rejected';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}

/** What the title does not already say; `null` keeps a plain event to one line. */
function describeEvent(event: AgentEvent): string | null {
  switch (event.type) {
    case 'queued':
    case 'running':
      return null;
    case 'step':
      return event.detail ?? null;
    case 'tool.call':
      return event.argsSummary ? `${event.toolName} (${event.argsSummary})` : event.toolName;
    case 'tool.result':
      return event.outputSummary ? `${event.toolName}: ${event.outputSummary}` : event.toolName;
    case 'message.delta':
      return event.delta;
    case 'awaiting_approval':
      return event.prompt;
    case 'resumed':
      return event.note ?? null;
    case 'completed':
      return event.output ?? null;
    case 'failed':
      return event.code ? `[${event.code}] ${event.error}` : event.error;
    case 'cancelled':
      return event.reason ?? null;
  }
}

/** The palette role of one event type: success, danger, warning or the neutral step. */
function eventColor(event: AgentEvent): string {
  switch (event.type) {
    case 'completed':
      return 'teal';
    case 'failed':
      return 'red';
    case 'awaiting_approval':
      return 'yellow';
    case 'cancelled':
      return 'gray';
    default:
      return 'blue';
  }
}

/** The bullet's mark; colour alone never carries the meaning. */
function eventIcon(event: AgentEvent): PhosphorIcon {
  switch (event.type) {
    case 'completed':
      return CheckIcon;
    case 'failed':
    case 'cancelled':
      return XIcon;
    case 'awaiting_approval':
      return HandPalmIcon;
    case 'tool.call':
    case 'tool.result':
      return WrenchIcon;
    default:
      return CircleIcon;
  }
}

/** A streamed reply arrives in fragments; consecutive ones read as the single reply they are. */
function mergeReply(events: AgentEvent[]): AgentEvent[] {
  const merged: AgentEvent[] = [];
  for (const event of events) {
    const last = merged.at(-1);
    if (event.type === 'message.delta' && last?.type === 'message.delta') {
      merged[merged.length - 1] = { ...last, delta: last.delta + event.delta };
    } else {
      merged.push(event);
    }
  }
  return merged;
}

export interface EventTimelineProps {
  events: AgentEvent[];
}

/**
 * The run's event log, newest last, as a Mantine `Timeline` (RULE-mantine-full, docs/ui-guide.md
 * §10 "Timeline / history").
 *
 * Each row keeps its `seq` and event `type` as data attributes. It reads as an icon, the event in
 * the owner's words and its time of day in the owner's locale (ui-checklist D6), with a second line
 * only when there is more to say. A completed, failed or awaiting run takes its palette role.
 *
 * `Timeline` paints a `div`-based body rather than a list, so the log keeps its list semantics
 * through an explicit `list` role and one `listitem` per event: the identity the registry gives it
 * (`role="list"`, name `Event timeline`) is unchanged.
 */
export function EventTimeline({ events }: EventTimelineProps) {
  if (events.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        Waiting for events…
      </Text>
    );
  }

  return (
    <Timeline role="list" aria-label="Event timeline" bulletSize={24} lineWidth={2}>
      {mergeReply(events).map((event) => {
        const BulletIcon = eventIcon(event);
        const description = describeEvent(event);
        return (
          <Timeline.Item
            key={event.seq}
            role="listitem"
            data-seq={event.seq}
            data-type={event.type}
            color={eventColor(event)}
            bullet={<BulletIcon size={12} weight="bold" aria-hidden />}
            title={
              <Group gap="xs" wrap="wrap">
                <Text size="sm" fw={600}>
                  {eventTitle(event)}
                </Text>
                <Text size="xs" c="dimmed" className={classes.tabularNums}>
                  {formatTime(event.ts)}
                </Text>
              </Group>
            }
          >
            {description ? (
              <Text size="sm" className={classes.wrapAnywhere}>
                {description}
              </Text>
            ) : null}
          </Timeline.Item>
        );
      })}
    </Timeline>
  );
}
