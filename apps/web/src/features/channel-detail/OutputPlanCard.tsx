import { useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  Collapse,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Timeline,
  Title,
  Tooltip,
  VisuallyHidden,
} from '@mantine/core';
import { useHotkeys, useId } from '@mantine/hooks';
import { DragDropContext, Draggable, Droppable, useTouchSensor } from '@hello-pangea/dnd';
import {
  IconAlertCircle,
  IconArrowDown,
  IconCheck,
  IconFileText,
  IconFlag,
  IconHandStop,
  IconMovie,
  IconPlayerPause,
  IconPlus,
  IconScissors,
  IconSearch,
  IconWand,
} from '@tabler/icons-react';
import type { ChannelDetail, OutputType, SalvageMode, StepId, StepReviewMode } from '@aio/contract';
import { ActorChip } from '../../shared/ui/ActorChip';
import { InfoTip } from '../../shared/ui/InfoTip';
import { TID, UI } from '../../shared/ui/test-ids';
import type { WriteAttempt } from './channelDetailForm';
import { EditOutputModal } from './AddOutputModal';
import { STEP_LABELS, plural, reviewPausesSummary } from './channelDetailLabels';
import { OutputRow } from './OutputRow';
import rowStyles from './outputPlan.module.css';
import { TOUCH } from './touch';
import { isAnyStepKind, useOutputPlanReorder } from './useOutputPlanReorder';
import { usePointerMouseSensor } from './usePointerMouseSensor';
import type { ChannelWrites } from './useChannelWrites';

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

const TOOLTIP_EVENTS = { hover: true, focus: true, touch: true } as const;

const PRODUCTION_PLAN_ANCHOR = 'production-plan';

/** A step shows its first rows only; the rest sit behind `Show N more in <Step>` (ui-guide §1.4). */
const VISIBLE_STEP_OUTPUTS = 3;

function showMoreStepOutputsName(step: StepId, count: number): string {
  return UI.showMoreStepOutputsButton(STEP_LABELS[step], count).name;
}

function showLessStepOutputsName(step: StepId): string {
  return UI.showLessStepOutputsButton(STEP_LABELS[step]).name;
}

/**
 * Steps that must open because an output newly landed on a hidden index: a move, keyboard drag,
 * drop or add that puts an output at position > 3 of a step it was not hidden in before.
 */
function stepsRevealingMovedOutputs(
  previous: readonly OutputType[],
  next: readonly OutputType[],
): StepId[] {
  const before = new Map<string, { step: StepId; index: number }>();
  const counters = new Map<StepId, number>();
  for (const output of previous) {
    const index = counters.get(output.step) ?? 0;
    counters.set(output.step, index + 1);
    before.set(output.id, { step: output.step, index });
  }
  counters.clear();
  const reveal = new Set<StepId>();
  for (const output of next) {
    const index = counters.get(output.step) ?? 0;
    counters.set(output.step, index + 1);
    if (index < VISIBLE_STEP_OUTPUTS) continue;
    const prior = before.get(output.id);
    if (!prior || prior.step !== output.step || prior.index < VISIBLE_STEP_OUTPUTS) {
      reveal.add(output.step);
    }
  }
  return [...reveal];
}
const PRODUCTION_PLAN_INFO =
  "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.";

/** One Tabler `bullet` per pipeline step (`REQ-channel-030` M1, `RULE-align`). */
const STEP_BULLETS: Record<StepId, ReactNode> = {
  topic: <IconFlag size={16} stroke={1.75} />,
  investigation: <IconSearch size={16} stroke={1.75} />,
  script: <IconFileText size={16} stroke={1.75} />,
  material: <IconScissors size={16} stroke={1.75} />,
  assembly: <IconMovie size={16} stroke={1.75} />,
};

interface SegmentedOptionItem {
  value: string;
  label: string;
  icon: ReactNode;
  tip: string;
}

interface SegmentedControlWithTipsProps {
  value: string;
  disabled: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  options: readonly SegmentedOptionItem[];
  onChange: (value: string) => void;
}

/**
 * Mantine `SegmentedControl` whose options show consequence `Tooltip`s on both label hover/touch
 * and keyboard radio focus (`RULE-explain`, WCAG 1.4.13).
 *
 * Mantine renders `<input type="radio">` as a sibling of `<label>`, so wrapping only the label text
 * in `<Tooltip>` handles pointer hover while `onFocusCapture` on the radio input (excluding mouse
 * pointerdowns) opens the option's tooltip when focused by keyboard or automation (`Escape` closes
 * it without blurring the radio).
 */
function SegmentedControlWithTips({
  value,
  disabled,
  ariaLabel,
  ariaLabelledBy,
  options,
  onChange,
}: SegmentedControlWithTipsProps) {
  const [focusedValue, setFocusedValue] = useState<string | null>(null);
  const pointerDownRef = useRef(false);

  useHotkeys(
    [
      [
        'Escape',
        () => {
          setFocusedValue(null);
        },
        { preventDefault: false },
      ],
    ],
    [],
  );

  return (
    <Box
      onPointerDownCapture={() => {
        pointerDownRef.current = true;
      }}
      onPointerUpCapture={() => {
        window.setTimeout(() => {
          pointerDownRef.current = false;
        }, 0);
      }}
      onFocusCapture={(event) => {
        if (pointerDownRef.current) {
          pointerDownRef.current = false;
          return;
        }
        if (event.target instanceof HTMLInputElement && event.target.type === 'radio') {
          setFocusedValue(event.target.value);
        }
      }}
      onBlurCapture={() => {
        pointerDownRef.current = false;
        setFocusedValue(null);
      }}
    >
      <SegmentedControl
        size="xs"
        transitionDuration={0}
        disabled={disabled}
        value={value}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        classNames={{
          root: rowStyles.segmentedRoot,
          label: rowStyles.segmentedLabel,
        }}
        onChange={(next) => {
          setFocusedValue(null);
          onChange(next);
        }}
        data={options.map((option) => ({
          value: option.value,
          label: (
            <Tooltip
              label={option.tip}
              opened={focusedValue === option.value ? true : undefined}
              position="top"
              withArrow
              openDelay={350}
              multiline
              maw={280}
              interactive
              hideDetached={false}
              transitionProps={{ duration: 0 }}
              events={TOOLTIP_EVENTS}
            >
              <Group gap={4} wrap="nowrap" align="center">
                {option.icon}
                <Text component="span" size="xs" fw={500} inherit>
                  {option.label}
                </Text>
              </Group>
            </Tooltip>
          ),
        }))}
      />
    </Box>
  );
}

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
  const salvageLabelId = useId();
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

  const salvageOptions: readonly SegmentedOptionItem[] = [
    {
      value: 'ai',
      label: 'AI repairs it',
      icon: <IconWand size={14} stroke={1.75} aria-hidden />,
      tip: 'An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails.',
    },
    {
      value: 'manual',
      label: 'I fix it',
      icon: <IconHandStop size={14} stroke={1.75} aria-hidden />,
      tip: 'The episode stops and waits for you to fix the output by hand.',
    },
  ];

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
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Group gap="md" align="center" wrap="wrap" miw={0}>
            <Group gap="xs" align="center" wrap="wrap" miw={0}>
              <Title order={2}>{UI.outputPlanSectionHeading.name}</Title>
              <InfoTip subject="the production plan" description={PRODUCTION_PLAN_INFO} />
              <Text size="xs" c="dimmed" className={rowStyles.tabularNums}>
                {`${plural(reorder.types.length, 'output')} · ${reviewPausesSummary(reviewPauseCount)}`}
              </Text>
            </Group>

            <Group gap="xs" align="center" wrap="wrap">
              <Text id={salvageLabelId} size="sm" c="dimmed">
                If an output fails its checks
              </Text>
              <SegmentedControlWithTips
                value={channel.outputPlan.salvage}
                disabled={busy}
                ariaLabelledBy={salvageLabelId}
                options={salvageOptions}
                onChange={(next) => {
                  if (next !== channel.outputPlan.salvage) {
                    onSalvageChange(next as SalvageMode);
                  }
                }}
              />
            </Group>
          </Group>

          <Button
            variant="default"
            leftSection={<IconPlus size={16} stroke={1.75} />}
            onClick={onOpenAddOutput}
            disabled={busy}
            {...TOUCH}
          >
            {UI.addOutputButton.name}
          </Button>
        </Group>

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
