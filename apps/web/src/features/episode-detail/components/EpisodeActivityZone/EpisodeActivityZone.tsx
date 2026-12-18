import { forwardRef, type ReactNode } from 'react';
import type { EpisodeDetail } from '@aio/contract';
import {
  Anchor,
  Button,
  Card,
  Code,
  Group,
  Stack,
  Text,
  ThemeIcon,
  Timeline,
  Title,
} from '@mantine/core';
import {
  ArrowClockwiseIcon,
  HandPalmIcon,
  HourglassIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import { TID, UI, ordinal } from '../../../../shared/ui';
import { canRetry, showsActivity } from '../../model/episodeDetailModel';
import classes from './EpisodeActivityZone.module.css';

/** One live step of the producing run, as the event stream reported it. */
export interface EpisodeLiveStep {
  seq: number;
  /** The canonical task name (`episode.script.voice-over`). */
  node: string;
  /** Extra words the event carried (`Waiting for playbook moves (2)`). */
  detail?: string;
}

export interface EpisodeActivityZoneProps {
  episode: EpisodeDetail;
  steps: ReadonlyArray<EpisodeLiveStep>;
  /** True between a dropped stream and the next event on a reopened one (`REQ-video-ui-004` M4). */
  reconnecting: boolean;
  writePending: boolean;
  onRetry: () => void;
}

/**
 * `Production activity` (`RULE-activity-zone`, `REQ-video-ui-004`), directly under the profile.
 *
 * - **waiting** — the place in line (`Waiting · 2nd in line`); the page polls until admitted;
 * - **producing** — the run's live steps as a vertical `Timeline` of canonical mono task names,
 *   latest last, with `Reconnecting to live updates…` while no stream delivers;
 * - **held** — `Waiting for review` and `Review outputs` → `#steps`;
 * - **failed** — the exact `failedTask` in `Code` and `failedError`, then `Retry` for a task failure
 *   or, once the checklist is exhausted, the way to `Rework` instead (never `Retry`).
 *
 * An idle episode (`planned`, `cancelled`, `done`) renders none, not a placeholder. The region takes
 * focus after a rework starts, so it is focusable (`tabIndex={-1}`).
 */
export const EpisodeActivityZone = forwardRef<HTMLElement, EpisodeActivityZoneProps>(
  function EpisodeActivityZone({ episode, steps, reconnecting, writePending, onRetry }, ref): ReactNode {
    if (!showsActivity(episode)) return null;
    const failed = episode.status === 'failed';
    const held = episode.status === 'held';
    const waiting = episode.status === 'waiting';
    const producing = episode.status === 'producing';
    const exhausted = failed && !canRetry(episode);

    return (
      <Card
        ref={ref as React.Ref<HTMLDivElement>}
        component="section"
        aria-labelledby="episode-activity-heading"
        data-testid={TID.episodeActivity}
        tabIndex={-1}
        className={classes.zone}
      >
        <Stack gap="md">
          <Group gap="xs" align="center" wrap="nowrap" miw={0}>
            <ThemeIcon
              size={28}
              radius="sm"
              variant="light"
              color={failed ? 'red' : held ? 'yellow' : waiting ? 'gray' : 'cobalt'}
              aria-hidden
            >
              {failed ? (
                <WarningCircleIcon size={16} />
              ) : held ? (
                <HandPalmIcon size={16} />
              ) : waiting ? (
                <HourglassIcon size={16} />
              ) : (
                <ArrowClockwiseIcon size={16} />
              )}
            </ThemeIcon>
            <Title order={2} id="episode-activity-heading">
              {UI.episodeActivitySection.name}
            </Title>
          </Group>

          {waiting ? (
            <Text size="sm">
              {episode.linePosition !== null
                ? `Waiting · ${ordinal(episode.linePosition)} in line`
                : 'Waiting'}
            </Text>
          ) : null}

          {held ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Text size="sm">Waiting for review</Text>
              <Anchor href="#steps">{UI.reviewOutputsLink.name}</Anchor>
            </Group>
          ) : null}

          {failed ? (
            <Stack gap="xs">
              {episode.failedTask ? (
                <Text size="sm" c="dimmed">
                  Failed task · <Code data-testid={TID.episodeFailedTaskCode}>{episode.failedTask}</Code>
                </Text>
              ) : null}
              {episode.failedError ? (
                <Text size="sm" className={classes.wrapAnywhere}>
                  {episode.failedError}
                </Text>
              ) : null}
              {exhausted ? (
                <Group gap="sm" wrap="wrap" align="center">
                  <Text size="sm" c="dimmed">
                    The checks ran out of tries. Rework the step to try again.
                  </Text>
                  <Anchor href="#steps">Go to steps</Anchor>
                </Group>
              ) : (
                <Group gap="sm">
                  <Button
                    type="button"
                    variant="filled"
                    disabled={writePending}
                    onClick={onRetry}
                    mih={{ base: 44, sm: 'auto' }}
                  >
                    {UI.episodeRetryButton.name}
                  </Button>
                </Group>
              )}
            </Stack>
          ) : null}

          {producing ? (
            <Stack gap="sm">
              {reconnecting ? (
                <Text size="sm" c="dimmed">
                  Reconnecting to live updates…
                </Text>
              ) : null}
              {steps.length === 0 ? (
                <Text size="sm" c="dimmed" data-testid={TID.episodeActivityStep}>
                  {episode.currentStep
                    ? `Working on ${episode.currentStep}…`
                    : 'Waiting for the first step…'}
                </Text>
              ) : (
                <Timeline active={steps.length} bulletSize={24} lineWidth={2}>
                  {steps.map((step) => (
                    <Timeline.Item
                      key={step.seq}
                      data-testid={TID.episodeActivityStep}
                      title={<Code>{step.node}</Code>}
                    >
                      {step.detail ? (
                        <Text size="xs" c="dimmed">
                          {step.detail}
                        </Text>
                      ) : null}
                    </Timeline.Item>
                  ))}
                </Timeline>
              )}
            </Stack>
          ) : null}
        </Stack>
      </Card>
    );
  },
);
