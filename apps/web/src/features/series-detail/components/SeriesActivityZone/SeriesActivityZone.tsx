import type { ReactNode } from 'react';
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
import { ArrowClockwiseIcon, HandPalmIcon, WarningCircleIcon } from '@phosphor-icons/react';
import type { SeriesDetail } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import type { LiveStep } from '../../hooks';
import {
  isChecklistExhausted,
  latestStepPerNode,
  showsActivity,
} from '../../model/seriesDetailModel';
import classes from './SeriesActivityZone.module.css';

export interface SeriesActivityZoneProps {
  /**
   * The first read is still in flight: the zone holds its place on the page (its region exists before
   * the state is known, so a live run never shifts the layout) without claiming a status.
   */
  loading?: boolean;
  series?: SeriesDetail;
  steps?: ReadonlyArray<LiveStep>;
  /** True between a closed or failed stream and the next open one (`REQ-series-015` M8). */
  reconnecting?: boolean;
  writePending?: boolean;
  onRetry?: () => void;
  onRework?: () => void;
}

/** The in-page anchors the zone links to, and the section cards that own them. */
export const SERIES_PLAN_ANCHOR = 'series-plan';
export const SERIES_CHECKLIST_ANCHOR = 'series-checklist';

/**
 * The live production zone under the profile header (`RULE-activity-zone`, `REQ-series-015`,
 * `REQ-series-ui-005`).
 *
 * One zone for the three states the owner has to watch or answer:
 *
 * - **drafting** — the run's steps as a vertical `Timeline` of canonical mono task names, latest
 *   last, with `Reconnecting to live updates…` while no stream is open (M1, M8);
 * - **proposed** — the run waits for the owner, with `Review plan` → `#series-plan`;
 * - **failed** — the exact `failedTask` in `Code` and its `failedError`, plus the one recovery the
 *   failure allows: `Retry` for a task failure (M2), or `Rework plan` together with `View failed
 *   checks` → `#series-checklist` for a checklist-exhausted failure, never `Retry` (N1).
 *
 * It renders only for those states, so an idle series shows none (`REQ-series-ui-005.N1`).
 */
export function SeriesActivityZone({
  loading = false,
  series,
  steps = [],
  reconnecting = false,
  writePending = false,
  onRetry,
  onRework,
}: SeriesActivityZoneProps): ReactNode {
  const exhausted = series ? isChecklistExhausted(series) : false;
  /** One row per task, latest last: a repeated step never doubles a row (`REQ-series-015` S9). */
  const shownSteps = latestStepPerNode(steps);
  const failed = series?.planStatus === 'failed';
  const drafting = series?.planStatus === 'drafting';
  const waiting = series?.planStatus === 'proposed';

  /*
   * The zone holds its one slot for the page's whole life: while the first read is in flight it is the
   * same `series-activity` region carrying a skeleton, so the live region is never re-mounted when the
   * state lands. An idle series renders none at all (`REQ-series-ui-005` N1) — the page decides that,
   * so one component never both claims a slot and disappears from it.
   */
  /*
   * The zone exists only for work to report: active, waiting for the owner, or failed with its
   * recovery (`REQ-series-ui-005` M1, N1). It is absent on an idle series and absent while the first
   * read is still pending, so an idle series never flashes an activity skeleton.
   */
  if (loading || !series || !showsActivity(series)) return null;

  return (
    <Card
      component="section"
      aria-label="Activity"
      data-testid={TID.seriesActivity}
      className={classes.zone}
    >
      <Stack gap="md">
        <Group gap="xs" align="center" wrap="nowrap" miw={0}>
          <ThemeIcon
            size={28}
            radius="sm"
            variant="light"
            color={failed ? 'red' : waiting ? 'yellow' : 'cobalt'}
            aria-hidden
          >
            {failed ? (
              <WarningCircleIcon size={16} />
            ) : waiting ? (
              <HandPalmIcon size={16} />
            ) : (
              <ArrowClockwiseIcon size={16} />
            )}
          </ThemeIcon>
          <Title order={2}>
            {failed ? 'Plan failed' : waiting ? 'Waiting for you' : 'Drafting plan'}
          </Title>
        </Group>

        {failed ? (
          <Stack gap="xs">
            {series.failedTask ? (
              <Text size="sm" c="dimmed">
                Failed task · <Code>{series.failedTask}</Code>
              </Text>
            ) : null}
            {series.failedError ? (
              <Text size="sm" className={classes.wrapAnywhere}>
                {series.failedError}
              </Text>
            ) : null}
            <Group gap="sm" wrap="wrap">
              {exhausted ? (
                <>
                  <Button
                    type="button"
                    variant="filled"
                    disabled={writePending}
                    onClick={() => onRework?.()}
                    mih={{ base: 44, sm: 'auto' }}
                  >
                    {UI.reworkPlanButton.name}
                  </Button>
                  <Anchor href={`#${SERIES_CHECKLIST_ANCHOR}`}>
                    {UI.viewFailedChecksLink.name}
                  </Anchor>
                </>
              ) : (
                <Button
                  type="button"
                  variant="filled"
                  disabled={writePending}
                  onClick={() => onRetry?.()}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.retryPlanButton.name}
                </Button>
              )}
            </Group>
          </Stack>
        ) : null}

        {waiting ? (
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Text size="sm" c="dimmed">
              The plan is ready to review.
            </Text>
            <Anchor href={`#${SERIES_PLAN_ANCHOR}`}>{UI.reviewPlanLink.name}</Anchor>
          </Group>
        ) : null}

        {/*
         * The run's steps stay listed while the plan waits for the owner: the timeline is the record
         * of what the run has done, not just a live indicator, so `series.plan.draft` is still on the
         * page at `proposed` (REQ-series-015 S9 asserts the reconnect never showed one twice).
         */}
        {drafting || waiting ? (
          <Stack gap="sm">
            {drafting && reconnecting ? (
              <Text size="sm" c="dimmed" className={classes.reconnecting}>
                Reconnecting to live updates…
              </Text>
            ) : null}
            {shownSteps.length === 0 ? (
              drafting ? (
                <Text size="sm" c="dimmed">
                  Waiting for the first step…
                </Text>
              ) : null
            ) : (
              <Timeline active={shownSteps.length} bulletSize={24} lineWidth={2}>
                {shownSteps.map((step) => (
                  <Timeline.Item key={step.seq} title={<Code>{step.node}</Code>}>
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
}
