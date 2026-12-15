import { forwardRef, type ReactNode } from 'react';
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
  CheckIcon,
  DotsThreeIcon,
  HandPalmIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import type { MoveVersionDetail } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import {
  MOVE_CHECKLIST_ANCHOR,
  canRetry,
  isChecklistExhausted,
  isWaitingForApproval,
  showsActivity,
  type LiveStep,
} from '../../model/moveDetailModel';
import classes from './MoveActivityZone.module.css';

export interface MoveActivityZoneProps {
  version: MoveVersionDetail;
  /** The followed run's events, in seq order, never twice. */
  steps: ReadonlyArray<LiveStep>;
  /** True between a closed or failed stream and the next open one (`REQ-playbook-ui-004.M5`). */
  reconnecting: boolean;
  writePending: boolean;
  onRetry: () => void;
  onRevise: () => void;
}

/**
 * `Build activity`, directly under the profile header (`RULE-activity-zone`,
 * `REQ-playbook-ui-004`).
 *
 * One zone for the three states the owner watches or answers, and none otherwise (`N1`):
 *
 * - **building** — the run's events as a vertical `Timeline`, canonical task names in mono `Code`,
 *   with `Reconnecting to live updates…` while no stream is open (`M2`, `M5`);
 * - **waiting** — a passing build waits for the owner, with `Review checklist` → `#move-checklist`
 *   (`M3`);
 * - **failed** — the exact `failedTask` in `Code` and its `failedError`, with the one recovery the
 *   failure allows: `Retry` for a transient failure, or `Revise move` + `View failed checks` for a
 *   checklist-exhausted one — decided from the review rounds, never the error text (`M4`, `N2`).
 */
export const MoveActivityZone = forwardRef<HTMLElement, MoveActivityZoneProps>(
  function MoveActivityZone(
    { version, steps, reconnecting, writePending, onRetry, onRevise },
    ref,
  ): ReactNode {
    if (!showsActivity(version)) return null;

    const failed = version.buildStatus === 'failed';
    const waiting = isWaitingForApproval(version);
    const building = version.buildStatus === 'building';
    const exhausted = isChecklistExhausted(version);
    const touch = { mih: { base: 44, sm: 'auto' } } as const;

    return (
      <Card
        ref={ref}
        component="section"
        withBorder={false}
        aria-label={UI.moveActivitySection.name}
        data-testid={TID.moveActivity}
        tabIndex={-1}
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
              {failed ? 'Build failed' : waiting ? 'Waiting for you' : 'Building version'}
            </Title>
          </Group>

          {failed ? (
            <Stack gap="xs">
              {version.failedTask ? (
                <Text size="sm" c="dimmed">
                  {'Failed task · '}
                  <Code data-testid={TID.moveFailedTaskCode}>{version.failedTask}</Code>
                </Text>
              ) : null}
              {version.failedError ? (
                <Text size="sm" className={classes.wrapAnywhere}>
                  {version.failedError}
                </Text>
              ) : null}
              <Group gap="sm" wrap="wrap" align="center">
                {exhausted ? (
                  <>
                    <Button
                      type="button"
                      variant="filled"
                      disabled={writePending}
                      onClick={onRevise}
                      {...touch}
                    >
                      {UI.reviseMoveButton.name}
                    </Button>
                    <Anchor href={`#${MOVE_CHECKLIST_ANCHOR}`} className={classes.anchor}>
                      {UI.viewFailedChecksLink.name}
                    </Anchor>
                  </>
                ) : canRetry(version) ? (
                  <Button
                    type="button"
                    variant="filled"
                    disabled={writePending}
                    onClick={onRetry}
                    {...touch}
                  >
                    {UI.retryMoveButton.name}
                  </Button>
                ) : null}
              </Group>
            </Stack>
          ) : null}

          {waiting ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Text size="sm" c="dimmed">
                The checklist passed.
              </Text>
              <Anchor href={`#${MOVE_CHECKLIST_ANCHOR}`} className={classes.anchor}>
                {UI.reviewChecklistLink.name}
              </Anchor>
            </Group>
          ) : null}

          {building ? (
            <Stack gap="sm">
              {reconnecting ? (
                <Text size="sm" c="dimmed">
                  Reconnecting to live updates…
                </Text>
              ) : null}
              {steps.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Waiting for the first step…
                </Text>
              ) : (
                <Timeline active={steps.length - 1} bulletSize={32} lineWidth={2}>
                  {steps.map((step, index) => (
                    <Timeline.Item
                      key={step.seq}
                      data-testid={TID.moveActivityStep}
                      bullet={
                        index === steps.length - 1 ? (
                          <DotsThreeIcon size={16} aria-hidden />
                        ) : (
                          <CheckIcon size={16} aria-hidden />
                        )
                      }
                      title={
                        step.node ? (
                          <Code>{step.node}</Code>
                        ) : (
                          <Text component="span" size="sm" fw={600}>
                            {step.label}
                          </Text>
                        )
                      }
                    >
                      {step.node && step.label ? (
                        <Text size="sm" c="dimmed">
                          {step.label}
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
