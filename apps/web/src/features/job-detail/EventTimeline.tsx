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

export function EventTimeline({ events }: EventTimelineProps) {
  if (events.length === 0) {
    return <p className="muted">Waiting for events...</p>;
  }

  return (
    <ol className="timeline" aria-label="Event timeline">
      {events.map((event) => (
        <li key={event.seq} className="timeline__item" data-seq={event.seq} data-type={event.type}>
          <div className="timeline__head">
            <div className="timeline__left">
              <span className="timeline__seq">#{event.seq}</span>
              <span className="timeline__type">{event.type}</span>
            </div>
            <time className="timeline__ts" dateTime={event.ts}>
              {event.ts}
            </time>
          </div>
          <p className="timeline__detail">{describeEvent(event)}</p>
        </li>
      ))}
    </ol>
  );
}
