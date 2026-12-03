import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  Collapse,
  Group,
  Paper,
  Stack,
  Text,
  Timeline,
  Title,
  VisuallyHidden,
} from '@mantine/core';
import { DragDropContext, Draggable, Droppable, useTouchSensor } from '@hello-pangea/dnd';
import { useQuery } from '@tanstack/react-query';
import { IconAlertCircle, IconArrowDown, IconCheck, IconPlayerPause } from '@tabler/icons-react';
import type { ChannelDetail, OutputType, SalvageMode, StepId, StepReviewMode } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { ActorChip } from '../../../../shared/ui';
import { TID } from '../../../../shared/ui';
import type { WriteAttempt } from '../../model/channelDetailForm';
import { EditOutputModal } from '../../modals/AddOutputModal';
import { STEP_LABELS, plural } from '../../model/channelDetailLabels';
import {
  PRODUCTION_PLAN_ANCHOR,
  VISIBLE_STEP_OUTPUTS,
  showMoreStepOutputsName,
  showLessStepOutputsName,
  stepsRevealingMovedOutputs,
} from './outputPlanDisplay';
import { SegmentedControlWithTips, type SegmentedOptionItem } from './SegmentedControlWithTips';
import { STEP_BULLETS } from './outputPlanBullets';
import { OutputPlanHeader } from './OutputPlanHeader';
import { OutputRow } from './OutputRow';
import rowStyles from './outputPlan.module.css';
import { TOUCH } from '../../model/touch';
import { isAnyStepKind, useOutputPlanReorder } from '../../hooks/useOutputPlanReorder';
import { usePointerMouseSensor } from '../../hooks/usePointerMouseSensor';
import type { ChannelWrites } from '../../hooks/useChannelWrites';

export interface OutputPlanCardProps {
  channel: ChannelDetail;
  writePending: boolean;
  writes?: ChannelWrites;
  onToggleStepReview: (step: StepId, mode: StepReviewMode) => void;
  onToggleOutputApprover: (target: OutputType) => void;
  onMoveOutput: (target: OutputType, direction: -1 | 1) => void;
  onRemoveOutput: (target: OutputType) => void;
  onSalvageChange: (salvage: SalvageMode) => void;
  onOpenAddOutput: () => void;
  onEditOutputBrief?: (
    target: OutputType,
    patch: { brief: string; checklist: string[] },
  ) => Promise<WriteAttempt>;
}

/** `@hello-pangea/dnd` drives pointer and touch drag only; keyboard drag uses the handle handler. */
const POINTER_SENSORS = [usePointerMouseSensor, useTouchSensor];

/**
 * `Production plan` card (`REQ-channel-030`, `REQ-channel-035`, `REQ-channel-036`): the five
 * fixed episode steps as a vertical Mantine `Timeline` with 32px Tabler bullets aligned to step
 * titles, `Pause for me` / `Keep going` `SegmentedControl`s, gate bands, shared-grid output rows,
 * `@hello-pangea/dnd` + keyboard + menu reordering with `basePlan` CAS, and consequence feedback.
 */
export function OutputPlanCard({
  channel,
  writePending,
  writes,
  onToggleStepReview,
  onToggleOutputApprover,
  onRemoveOutput,
  onSalvageChange,
  onOpenAddOutput,
  onEditOutputBrief,
}: OutputPlanCardProps) {
  const { orpc } = useApi();
  const presets = useQuery(orpc.channels.listPresets.queryOptions());
  const reorder = useOutputPlanReorder(channel, writePending, writes);
  const busy = writePending || reorder.pending;
  const [editingOutputId, setEditingOutputId] = useState<string | null>(null);
  // Per-step expansion lives here, keyed by step, so a refetch of the channel keeps it.
  const [expandedSteps, setExpandedSteps] = useState<ReadonlySet<StepId>>(() => new Set());
  const [shownTypes, setShownTypes] = useState(reorder.types);
  if (shownTypes !== reorder.types) {
    // Expand during render (not in an effect) so a keyboard-dragged row never unmounts mid-move.
    const reveal = stepsRevealingMovedOutputs(shownTypes, reorder.types).filter(
      (step) => !expandedSteps.has(step),
    );
    setShownTypes(reorder.types);
    if (reveal.length > 0) setExpandedSteps(new Set([...expandedSteps, ...reveal]));
  }
  const toggleStep = (step: StepId) => {
    setExpandedSteps((current) => {
      const next = new Set(current);
      if (next.has(step)) next.delete(step);
      else next.add(step);
      return next;
    });
  };

  const draggingOutput =
    reorder.draggingId === null
      ? null
      : (reorder.types.find((output) => output.id === reorder.draggingId) ?? null);
  const crossStepDrop = draggingOutput === null || isAnyStepKind(draggingOutput.kind);

  const reviewPauseCount = channel.reviewMap.steps.filter((step) => step.mode === 'owner').length;
  const editingOutput =
    editingOutputId === null
      ? null
      : (channel.outputPlan.types.find((output) => output.id === editingOutputId) ?? null);

  return (
    <Card
      component="section"
      id={PRODUCTION_PLAN_ANCHOR}
      className={rowStyles.productionPlanAnchor}
      data-testid={TID.sectionCard}
      p={{ base: 'sm', sm: 'md' }}
    >
      <VisuallyHidden aria-live="polite" aria-atomic="true">
        {reorder.announcement}
      </VisuallyHidden>
      <Stack gap="xs">
        <OutputPlanHeader
          salvage={channel.outputPlan.salvage}
          outputCount={reorder.types.length}
          reviewPauseCount={reviewPauseCount}
          busy={busy}
          onSalvageChange={onSalvageChange}
          onOpenAddOutput={onOpenAddOutput}
        />

        <Group gap="md" wrap="wrap" align="center" aria-label="Legend">
          <Group gap={6} wrap="wrap" align="center">
            <ActorChip actor="you" />
            <ActorChip actor="agent" />
            <Text component="span" size="xs" c="dimmed">
              = who signs off on the output
            </Text>
          </Group>
          <Group gap={6} wrap="nowrap" align="center">
            <Box className={rowStyles.legendPauseSwatch} aria-hidden="true">
              <IconPlayerPause size={14} stroke={1.75} />
            </Box>
            <Text component="span" size="xs" c="dimmed">
              = pipeline waits for your review
            </Text>
          </Group>
        </Group>

        {channel.planValidation.problems.length > 0 ? (
          <Stack gap="xs">
            {channel.planValidation.problems.map((problem, index) => (
              <Alert
                key={`${problem.code}-${index}`}
                variant="light"
                color="red"
                icon={<IconAlertCircle size={16} stroke={1.75} />}
                classNames={{
                  root: rowStyles.planProblem,
                  body: rowStyles.planProblemBody,
                  message: rowStyles.planProblemMessage,
                }}
                data-testid={TID.planProblemBadge}
                data-status="failed"
              >
                {problem.message}
              </Alert>
            ))}
          </Stack>
        ) : null}

        <DragDropContext
          enableDefaultSensors={false}
          sensors={POINTER_SENSORS}
          onBeforeDragStart={(start) => reorder.onDragStart(start.draggableId)}
          onDragStart={(start) => reorder.onDragStart(start.draggableId)}
          onDragEnd={(result) => {
            const { destination } = result;
            // A drop below the visible rows of a collapsed step opens it so the row stays in view.
            if (destination && destination.index >= VISIBLE_STEP_OUTPUTS) {
              const step = destination.droppableId as StepId;
              setExpandedSteps((current) =>
                current.has(step) ? current : new Set([...current, step]),
              );
            }
            reorder.onDragEnd(result);
          }}
        >
          <Timeline
            bulletSize={32}
            lineWidth={1}
            classNames={{
              item: rowStyles.timelineItem,
              itemBody: rowStyles.timelineItemBody,
              itemBullet: rowStyles.timelineBullet,
              itemTitle: rowStyles.timelineItemTitle,
            }}
          >
            {channel.reviewMap.steps.map((stepInfo, stepIndex) => {
              const stepOutputs = reorder.types.filter((type) => type.step === stepInfo.step);
              const nextStepInfo = channel.reviewMap.steps[stepIndex + 1];
              const isPaused = stepInfo.mode === 'owner';
              const hiddenCount = Math.max(0, stepOutputs.length - VISIBLE_STEP_OUTPUTS);
              const stepExpanded = expandedSteps.has(stepInfo.step);
              const renderOutput = (output: OutputType, index: number) => (
                <Draggable
                  key={output.id}
                  draggableId={output.id}
                  index={index}
                  isDragDisabled={busy}
                  disableInteractiveElementBlocking
                >
                  {(dragProvided, dragSnapshot) => (
                    <OutputRow
                      output={output}
                      kindLabel={
                        presets.data?.outputKinds.find((kind) => kind.id === output.kind)?.label ??
                        output.name
                      }
                      dragProvided={dragProvided}
                      dragSnapshot={dragSnapshot}
                      keyboardDragging={reorder.keyboardDraggingId === output.id}
                      focusRestoreSeq={
                        reorder.focusTarget?.id === output.id ? reorder.focusTarget.seq : 0
                      }
                      busy={busy}
                      canMoveUp={reorder.canMoveUp(output)}
                      canMoveDown={reorder.canMoveDown(output)}
                      onMoveUp={() => reorder.moveUp(output)}
                      onMoveDown={() => reorder.moveDown(output)}
                      onToggleApprover={() => onToggleOutputApprover(output)}
                      onEditBrief={() => setEditingOutputId(output.id)}
                      onRemove={() => onRemoveOutput(output)}
                      onHandleKeyDown={(event) => reorder.onHandleKeyDown(output, event)}
                    />
                  )}
                </Draggable>
              );

              const gateOptions: readonly SegmentedOptionItem[] = [
                {
                  value: 'owner',
                  label: 'Pause for me',
                  icon: <IconPlayerPause size={14} stroke={1.75} aria-hidden />,
                  tip: `When ${STEP_LABELS[stepInfo.step]} is done, the episode waits until you approve its outputs.`,
                },
                {
                  value: 'auto',
                  label: 'Keep going',
                  icon: <IconArrowDown size={14} stroke={1.75} aria-hidden />,
                  tip: nextStepInfo
                    ? `${STEP_LABELS[nextStepInfo.step]} starts as soon as ${STEP_LABELS[stepInfo.step]} passes its checks.`
                    : 'The episode finishes without your final review.',
                },
              ];

              return (
                <Timeline.Item
                  key={stepInfo.step}
                  data-testid={TID.stepTimelineItem(stepInfo.step)}
                  bullet={STEP_BULLETS[stepInfo.step]}
                  title={
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs" w="100%">
                      <Group gap="xs" align="center" wrap="nowrap" mih={32}>
                        <Title order={3} className={rowStyles.stepTitle}>
                          {STEP_LABELS[stepInfo.step]}
                        </Title>
                        <Text size="xs" c="dimmed" className={rowStyles.tabularNums}>
                          {plural(stepOutputs.length, 'output')}
                        </Text>
                      </Group>
                      <SegmentedControlWithTips
                        value={stepInfo.mode}
                        disabled={busy}
                        ariaLabel={`After ${STEP_LABELS[stepInfo.step]}`}
                        options={gateOptions}
                        onChange={(next) => {
                          if (next !== stepInfo.mode) {
                            onToggleStepReview(stepInfo.step, stepInfo.mode);
                          }
                        }}
                      />
                    </Group>
                  }
                >
                  <Droppable
                    droppableId={stepInfo.step}
                    isDropDisabled={
                      !crossStepDrop &&
                      draggingOutput !== null &&
                      stepInfo.step !== draggingOutput.step
                    }
                  >
                    {(dropProvided) => (
                      <Box
                        mt={4}
                        className={stepOutputs.length > 0 ? rowStyles.rows : undefined}
                        role={stepOutputs.length === 0 ? undefined : 'list'}
                        ref={dropProvided.innerRef}
                        {...dropProvided.droppableProps}
                      >
                        {stepOutputs.length === 0 ? (
                          <Paper withBorder radius="sm" p="xs" className={rowStyles.emptyStep}>
                            <Text size="sm" c="dimmed">
                              No outputs in this step. Drop one here or use Add output.
                            </Text>
                          </Paper>
                        ) : null}
                        {stepOutputs.slice(0, VISIBLE_STEP_OUTPUTS).map(renderOutput)}
                        {hiddenCount > 0 ? (
                          <Collapse
                            expanded={stepExpanded}
                            keepMounted={false}
                            transitionDuration={0}
                            className={rowStyles.rows}
                          >
                            {stepOutputs
                              .slice(VISIBLE_STEP_OUTPUTS)
                              .map((output, offset) =>
                                renderOutput(output, offset + VISIBLE_STEP_OUTPUTS),
                              )}
                          </Collapse>
                        ) : null}
                        {dropProvided.placeholder}
                      </Box>
                    )}
                  </Droppable>

                  {hiddenCount > 0 ? (
                    <Group justify="flex-start" className={rowStyles.stepToggleRow}>
                      <Button
                        variant="subtle"
                        size="compact-xs"
                        onClick={() => toggleStep(stepInfo.step)}
                        aria-expanded={stepExpanded}
                        {...TOUCH}
                      >
                        {stepExpanded
                          ? showLessStepOutputsName(stepInfo.step)
                          : showMoreStepOutputsName(stepInfo.step, hiddenCount)}
                      </Button>
                    </Group>
                  ) : null}

                  <Box
                    data-testid={TID.gateBand}
                    data-gate={isPaused ? 'pause' : 'flow'}
                    className={`${rowStyles.stepFooter} ${isPaused ? rowStyles.gatePause : rowStyles.gateFlow}`}
                  >
                    <Box className={rowStyles.gateIcon} aria-hidden="true">
                      {isPaused ? (
                        <IconPlayerPause size={15} stroke={1.75} />
                      ) : nextStepInfo ? (
                        <IconArrowDown size={15} stroke={1.75} />
                      ) : (
                        <IconCheck size={15} stroke={1.75} />
                      )}
                    </Box>
                    <Text component="span" size="xs" fw={500} className={rowStyles.gateText}>
                      {isPaused
                        ? `Pipeline pauses here until you review ${STEP_LABELS[stepInfo.step]}`
                        : nextStepInfo
                          ? `Continues to ${STEP_LABELS[nextStepInfo.step]} automatically`
                          : 'Episode is published without a final review'}
                    </Text>
                    <Box className={rowStyles.gateRule} aria-hidden="true" />
                  </Box>
                </Timeline.Item>
              );
            })}
          </Timeline>
        </DragDropContext>
      </Stack>

      <EditOutputModal
        output={editingOutput}
        writePending={busy}
        onClose={() => setEditingOutputId(null)}
        onSave={
          onEditOutputBrief ??
          (async () => ({
            saved: false,
            fieldErrors: {},
          }))
        }
      />
    </Card>
  );
}
