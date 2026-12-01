import { Code, Group, List, Stack, Text } from '@mantine/core';
import type { AgentEvent } from '@aio/contract';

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

export interface EventTimelineProps {
  events: AgentEvent[];
}

/**
 * The run's event log, newest last, as an ordered `List` named `Event timeline` — each row keeps
 * its `seq` and event `type` as data attributes, and the row leads with its seq and type while the
 * timestamp trails (docs/ui-guide.md §1 rule 4).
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
    <List type="ordered" aria-label="Event timeline" spacing="sm" size="sm">
      {events.map((event) => (
        <List.Item key={event.seq} data-seq={event.seq} data-type={event.type}>
          <Stack gap={4}>
            <Group gap="xs" wrap="wrap">
              <Code>{`#${event.seq}`}</Code>
              <Text size="xs" fw={600}>
                {event.type}
              </Text>
              <Text size="xs" c="dimmed" ff="monospace">
                {event.ts}
              </Text>
            </Group>
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
              {describeEvent(event)}
            </Text>
          </Stack>
        </List.Item>
      ))}
    </List>
  );
}
