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
  Switch,
  Text,
  Timeline,
  Title,
  Tooltip,
  VisuallyHidden,
} from '@mantine/core';
import { DragDropContext, Draggable, Droppable, useTouchSensor } from '@hello-pangea/dnd';
import { useQuery } from '@tanstack/react-query';
import { HandPalmIcon, WarningCircleIcon } from '@phosphor-icons/react';
import type { ChannelDetail, OutputType, SalvageMode, StepId, StepReviewMode } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import type { WriteAttempt } from '../../model/channelDetailForm';
import { EditOutputModal } from '../../modals/AddOutputModal';
import { STEP_LABELS } from '../../model/channelDetailLabels';
import {
  PRODUCTION_PLAN_ANCHOR,
  VISIBLE_STEP_OUTPUTS,
  stepsRevealingMovedOutputs,
} from './outputPlanDisplay';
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
 * fixed episode steps as a vertical Mantine `Timeline` with 32px Phosphor bullets aligned to step
 * titles, one bottom gate row per step (`D17`: a `Switch` centred on a 1px dashed neutral rule
 * when off or a 2px solid yellow rule + `HandPalmIcon` when on; its tooltip carries the
 * consequence), shared-grid output rows, drag + keyboard reordering (D11: no `Move up` /
 * `Move down`) with `basePlan` CAS, and consequence feedback.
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
          busy={busy}
          onSalvageChange={onSalvageChange}
          onOpenAddOutput={onOpenAddOutput}
        />

        {channel.planValidation.problems.length > 0 ? (
          <Stack gap="xs">
            {channel.planValidation.problems.map((problem, index) => (
              <Alert
                key={`${problem.code}-${index}`}
                variant="light"
                color="red"
                icon={<WarningCircleIcon size={16} />}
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
                      onToggleApprover={() => onToggleOutputApprover(output)}
                      onEditBrief={() => setEditingOutputId(output.id)}
                      onRemove={() => onRemoveOutput(output)}
                      onHandleKeyDown={(event) => reorder.onHandleKeyDown(output, event)}
                    />
                  )}
                </Draggable>
              );

              // D13 (`REQ-channel-030.S7`): the consequence of this step's answer, shown in the
              // switch's tooltip — checked waits for the owner, unchecked moves on immediately.
              const stepLabel = STEP_LABELS[stepInfo.step];
              const consequence = isPaused
                ? `When ${stepLabel} is done, the episode waits until you approve its outputs.`
                : nextStepInfo
                  ? `${STEP_LABELS[nextStepInfo.step]} starts as soon as ${stepLabel} passes its checks.`
                  : 'The episode finishes without your final review.';

              return (
                <Timeline.Item
                  key={stepInfo.step}
                  data-testid={TID.stepTimelineItem(stepInfo.step)}
                  bullet={STEP_BULLETS[stepInfo.step]}
                  title={
                    <Group
                      justify="flex-start"
                      align="center"
                      wrap="nowrap"
                      gap="xs"
                      w="100%"
                      className={rowStyles.stepHeader}
                    >
                      <Title order={3} className={rowStyles.stepTitle}>
                        {STEP_LABELS[stepInfo.step]}
                      </Title>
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
                              No outputs in this step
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
                        {stepExpanded ? UI.showLessButton.name : UI.showMoreButton.name}
                      </Button>
                    </Group>
                  ) : null}

                  <Box
                    className={rowStyles.stepGateRow}
                    data-testid={TID.stepGateRow}
                    data-gate={isPaused ? 'pause' : 'flow'}
                  >
                    <Box
                      aria-hidden="true"
                      data-testid={TID.stepGateRule}
                      className={rowStyles.stepGateRule}
                    />
                    <Tooltip
                      label={consequence}
                      openDelay={350}
                      transitionProps={{ duration: 0 }}
                      events={{ hover: true, focus: true, touch: true }}
                      position="bottom"
                      multiline
                      maw={280}
                      refProp="rootRef"
                    >
                      <Switch
                        size="sm"
                        color="yellow"
                        label={
                          <Group
                            component="span"
                            gap={6}
                            align="center"
                            wrap="nowrap"
                            className={rowStyles.stepGateLabelGroup}
                          >
                            {isPaused ? (
                              <HandPalmIcon
                                size={16}
                                aria-hidden="true"
                                data-testid={TID.stepGateIcon}
                                className={rowStyles.stepGateIcon}
                              />
                            ) : null}
                            <Text component="span" size="sm" className={rowStyles.stepGateLabelText}>
                              Pause for review
                            </Text>
                          </Group>
                        }
                        aria-label={`Pause after ${stepLabel} for review`}
                        checked={isPaused}
                        disabled={busy}
                        className={rowStyles.stepGateSwitch}
                        classNames={{
                          body: rowStyles.stepGateSwitchBody,
                          label: rowStyles.stepGateSwitchLabel,
                          input: rowStyles.stepGateSwitchInput,
                        }}
                        onChange={() => onToggleStepReview(stepInfo.step, stepInfo.mode)}
                      />
                    </Tooltip>
                    <Box
                      aria-hidden="true"
                      data-testid={TID.stepGateRule}
                      className={rowStyles.stepGateRule}
                    />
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
