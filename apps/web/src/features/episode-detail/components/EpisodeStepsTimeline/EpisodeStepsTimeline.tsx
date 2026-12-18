import { useState, type ReactNode } from 'react';
import type { EpisodeDetail } from '@aio/contract';
import { Box, Button, Card, Group, Stack, Text, Timeline, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  ArrowCounterClockwiseIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  FileIcon,
  FileTextIcon,
  FilmSlateIcon,
  ImagesIcon,
  MagnifyingGlassIcon,
  MapTrifoldIcon,
  MicrophoneIcon,
  PuzzlePieceIcon,
  ScissorsIcon,
  ScrollIcon,
  XCircleIcon,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import {
  ActorChip,
  CategoryText,
  FadeClamp,
  InfoTip,
  SERIES_PLAN_STATUS_COLORS,
  SERIES_PLAN_STATUS_LABELS,
  StatusPill,
  TID,
  UI,
} from '../../../../shared/ui';
import {
  EPISODE_STEPS,
  OUTPUT_STATUS_COLORS,
  OUTPUT_STATUS_LABELS,
  STEP_STATE_COLORS,
  STEP_STATE_LABELS,
  canApprove,
  canReworkStep,
  type EpisodeOutputView,
  type EpisodeStepId,
} from '../../model/episodeDetailModel';
import { EpisodeRow } from '../EpisodeRow';
import classes from './EpisodeStepsTimeline.module.css';

/** The in-page anchor `Review outputs` links to (`REQ-video-ui-004` M6). */
export const EPISODE_STEPS_ANCHOR = 'steps';

const STEP_ICONS: Record<EpisodeStepId, PhosphorIcon> = {
  investigation: MagnifyingGlassIcon,
  script: ScrollIcon,
  material: ImagesIcon,
  assembly: PuzzlePieceIcon,
};

const KIND_ICONS: Record<string, PhosphorIcon> = {
  video: FilmSlateIcon,
  script: ScrollIcon,
  'voice-over': MicrophoneIcon,
  clippings: ScissorsIcon,
  document: FileTextIcon,
};

function kindLabel(kind: string): string {
  const words = kind.replace(/[-_]+/g, ' ').trim();
  return words.length > 0 ? words[0]!.toUpperCase() + words.slice(1) : kind;
}

interface CheckLine {
  criterion: string;
  passed: boolean | null;
  note: string;
}

/**
 * The output's own checks: each criterion of its checklist, marked `Passed` / `Failed` by the latest
 * review round when that round judged it, else pending. Never another output's (`REQ-video-ui-005`
 * M5, N3).
 */
function outputChecks(output: EpisodeOutputView): CheckLine[] {
  const rounds = output.reviewRun?.rounds ?? [];
  const latest = rounds.at(-1) as
    | { checks?: Array<{ criterion?: unknown; passed?: unknown; note?: unknown }> }
    | undefined;
  const results = Array.isArray(latest?.checks) ? latest.checks : [];
  const resultOf = (criterion: string) =>
    results.find((check) => String(check.criterion ?? '') === criterion);
  if (output.checklist.length === 0) {
    return results.map((check) => ({
      criterion: String(check.criterion ?? ''),
      passed: Boolean(check.passed),
      note: typeof check.note === 'string' ? check.note : '',
    }));
  }
  return output.checklist.map((criterion) => {
    const result = resultOf(criterion);
    return result
      ? {
          criterion,
          passed: Boolean(result.passed),
          note: typeof result.note === 'string' ? result.note : '',
        }
      : { criterion, passed: null, note: '' };
  });
}

/** A short text summary of an output's content, when it carries one. */
function contentSummary(output: EpisodeOutputView): string {
  const content = output.content as Record<string, unknown> | null;
  if (!content) return '';
  for (const key of ['text', 'summary', 'script']) {
    const value = content[key];
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  }
  return '';
}

function OutputDetail({ output }: { output: EpisodeOutputView }): ReactNode {
  const KindIcon = KIND_ICONS[output.kind] ?? FileIcon;
  const checks = outputChecks(output);
  const summary = contentSummary(output);
  return (
    <Stack gap="xs">
      <CategoryText icon={KindIcon}>{kindLabel(output.kind)}</CategoryText>
      {output.note ? (
        <Text size="sm" c="dimmed">
          {output.note}
        </Text>
      ) : null}
      {summary ? (
        <FadeClamp label={`summary of ${output.name}`} lines={3} size="sm">
          {summary}
        </FadeClamp>
      ) : null}
      {checks.length > 0 ? (
        <Stack component="ul" gap={4} className={classes.checks}>
          {checks.map((check, index) => (
            <Group component="li" key={`${index}-${check.criterion}`} gap="xs" wrap="nowrap" align="flex-start">
              {check.passed === null ? (
                <CircleDashedIcon size={16} aria-label="Pending" />
              ) : check.passed ? (
                <CheckCircleIcon size={16} aria-label="Passed" color="var(--mantine-color-teal-6)" />
              ) : (
                <XCircleIcon size={16} aria-label="Failed" color="var(--mantine-color-red-6)" />
              )}
              <Stack gap={0} miw={0}>
                <Text size="sm">{check.criterion}</Text>
                {check.note && check.passed === false ? (
                  <Text size="xs" c="dimmed">
                    {check.note}
                  </Text>
                ) : null}
              </Stack>
            </Group>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

export interface EpisodeStepsTimelineProps {
  episode: EpisodeDetail;
  writePending: boolean;
  onApprove: (outputId: string) => void;
  onRework: (step: EpisodeStepId) => void;
}

/**
 * `Steps` (`REQ-video-ui-005`, `RULE-pipeline-steps`): the read-only series plan and the four
 * production steps as one vertical `Timeline` (32px Phosphor bullets), each with its dot status pill,
 * its `Rework {Step}` trigger once the step has started on a held, failed or done episode, and its
 * outputs as flat shared-grid rows. An output row expands to its own checks only; `Approve` appears
 * only on a proposed owner output of a held episode. There is no review switch, no reorder control
 * and no row menu: an episode's steps are a snapshot of the channel's plan.
 */
export function EpisodeStepsTimeline({
  episode,
  writePending,
  onApprove,
  onRework,
}: EpisodeStepsTimelineProps): ReactNode {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const stacked = useMediaQuery('(max-width: 47.99em)') ?? false;

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const lastStarted = EPISODE_STEPS.reduce((active, { key }, index) => {
    const state = episode.steps.find((step) => step.step === key)?.state;
    return state && state !== 'waiting' ? index + 1 : active;
  }, 0);

  const planStatus = episode.topic.seriesPlanStatus;

  return (
    <Card
      component="section"
      id={EPISODE_STEPS_ANCHOR}
      aria-labelledby="episode-steps-heading"
      className={classes.card}
    >
      <Group gap="xs" wrap="nowrap">
        <Title order={2} id="episode-steps-heading">
          {UI.episodeStepsSection.name}
        </Title>
        <InfoTip
          subject="steps"
          description="Series plan is read-only: the approved series plan. Each step runs the outputs the channel's production plan had when the step started; outputs you approve wait for your Approve, and Rework restarts a step with your notes."
        />
      </Group>

      <Timeline active={lastStarted} bulletSize={32} lineWidth={2} mt="md">
        <Timeline.Item
          data-testid={TID.episodeStepSection('topic')}
          bullet={<MapTrifoldIcon size={16} />}
          title={
            <Box className={classes.stepTitle}>
              <Title order={3} size="h5" className={classes.stepName}>
                Series plan
              </Title>
              <StatusPill
                status={planStatus}
                label={SERIES_PLAN_STATUS_LABELS[planStatus]}
                color={SERIES_PLAN_STATUS_COLORS[planStatus]}
              />
            </Box>
          }
        />

        {EPISODE_STEPS.map(({ key, label }) => {
          const step = episode.steps.find((item) => item.step === key);
          const state = step?.state ?? 'waiting';
          const StepIcon = STEP_ICONS[key];
          const outputs = step?.outputs ?? [];
          return (
            <Timeline.Item
              key={key}
              data-testid={TID.episodeStepSection(key)}
              bullet={<StepIcon size={16} />}
              title={
                <Box className={classes.stepTitle}>
                  <Title order={3} size="h5" className={classes.stepName}>
                    {label}
                  </Title>
                  <StatusPill
                    status={state}
                    label={STEP_STATE_LABELS[state]}
                    color={STEP_STATE_COLORS[state]}
                    pulsing={state === 'running'}
                  />
                  {canReworkStep(episode, step?.state) ? (
                    <Button
                      type="button"
                      variant="subtle"
                      size="compact-sm"
                      leftSection={<ArrowCounterClockwiseIcon size={14} />}
                      disabled={writePending}
                      onClick={() => onRework(key)}
                      mih={{ base: 44, sm: 'auto' }}
                    >
                      {UI.reworkStepButton(label).name}
                    </Button>
                  ) : null}
                </Box>
              }
            >
              {outputs.length > 0 ? (
                <Box
                  component="ul"
                  role="grid"
                  aria-label={`${label} outputs`}
                  className={classes.rows}
                >
                  {outputs.map((output) => {
                    const KindIcon = KIND_ICONS[output.kind] ?? FileIcon;
                    const approve = canApprove(episode, output);
                    return (
                      <EpisodeRow
                        key={output.id}
                        testId={TID.episodeOutputRow}
                        expanded={expanded.has(output.id)}
                        onToggle={() => toggle(output.id)}
                        stacked={stacked}
                        metaClassName={classes.outputMeta}
                        name={
                          <>
                            <KindIcon size={16} aria-hidden className={classes.kind} />
                            <Text component="span" size="sm" fw={500} truncate className={classes.name}>
                              {output.name}
                            </Text>
                          </>
                        }
                        meta={
                          <>
                            <ActorChip actor={output.approver === 'owner' ? 'you' : 'agent'} />
                            <StatusPill
                              status={output.status}
                              label={OUTPUT_STATUS_LABELS[output.status]}
                              color={OUTPUT_STATUS_COLORS[output.status]}
                            />
                            {approve ? (
                              <Button
                                type="button"
                                variant="light"
                                color="cobalt"
                                size="compact-sm"
                                disabled={writePending}
                                onClick={() => onApprove(output.id)}
                                mih={{ base: 44, sm: 'auto' }}
                              >
                                {UI.approveOutputButton.name}
                              </Button>
                            ) : null}
                          </>
                        }
                        detail={<OutputDetail output={output} />}
                      />
                    );
                  })}
                </Box>
              ) : null}
            </Timeline.Item>
          );
        })}
      </Timeline>
    </Card>
  );
}
