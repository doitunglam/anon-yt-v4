import { Code, Group, Stack, Text, Timeline } from '@mantine/core';
import type { AgentEvent } from '@aio/contract';
import { formatTime } from '../../shared/ui/formatTimestamp';
import classes from './jobDetail.module.css';

function describeEvent(event: AgentEvent): string {
  switch (event.type) {
    case 'queued':
      return 'Job queued';
    case 'running':
      return event.workerId ? `Started on worker ${event.workerId}` : 'Job running';
    case 'step':
      return event.detail ? `${event.node}: ${event.detail}` : `Node: ${event.node}`;
    case 'tool.call':
      return event.argsSummary
        ? `Calling ${event.toolName} (${event.argsSummary})`
        : `Calling ${event.toolName}`;
    case 'tool.result': {
      const outcome = event.ok ? 'ok' : 'error';
      return event.outputSummary
        ? `${event.toolName} [${outcome}]: ${event.outputSummary}`
        : `${event.toolName} [${outcome}]`;
    }
    case 'message.delta':
      return event.delta;
    case 'awaiting_approval':
      return event.prompt;
    case 'resumed': {
      const decision = event.approved ? 'Approved' : 'Rejected';
      return event.note ? `${decision}: ${event.note}` : decision;
    }
    case 'completed':
      return event.output ?? 'Job completed';
    case 'failed':
      return event.code ? `[${event.code}] ${event.error}` : event.error;
    case 'cancelled':
      return event.reason ?? 'Job cancelled';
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

export interface EventTimelineProps {
  events: AgentEvent[];
}

/**
 * The run's event log, newest last, as a Mantine `Timeline` (RULE-mantine-full, docs/ui-guide.md
 * §10 "Timeline / history").
 *
 * Each row keeps its `seq` and event `type` as data attributes, leads with its seq and type, and
 * trails its time of day, so the owner scans a run the way they read a log. A completed, failed or
 * awaiting run is tinted by the palette role it belongs to, and every time is formatted for the
 * reader's locale rather than shown as raw ISO (ui-checklist D6).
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
    <Timeline role="list" aria-label="Event timeline" bulletSize={20} lineWidth={2}>
      {events.map((event) => (
        <Timeline.Item
          key={event.seq}
          role="listitem"
          data-seq={event.seq}
          data-type={event.type}
          color={eventColor(event)}
          bullet={<Code>{`#${event.seq}`}</Code>}
          title={
            <Group gap="xs" wrap="wrap">
              <Text size="xs" fw={600}>
                {event.type}
              </Text>
              <Text size="xs" c="dimmed" ff="monospace" className={classes.tabularNums}>
                {formatTime(event.ts)}
              </Text>
            </Group>
          }
        >
          <Stack gap={4}>
            <Text size="sm" className={classes.wrapAnywhere}>
              {describeEvent(event)}
            </Text>
          </Stack>
        </Timeline.Item>
      ))}
    </Timeline>
  );
}
