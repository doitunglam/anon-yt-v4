import type { ReactNode } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  NativeSelect,
  Stack,
  Text,
  Timeline,
  Title,
  VisuallyHidden,
} from '@mantine/core';
import { DragDropContext, Draggable, Droppable, useTouchSensor } from '@hello-pangea/dnd';
import {
  IconFileText,
  IconFlag,
  IconMovie,
  IconPackages,
  IconPlus,
  IconSearch,
} from '@tabler/icons-react';
import type { ChannelDetail, OutputType, SalvageMode, StepId, StepReviewMode } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { REVIEW_MAP_ANCHOR } from './ActivityZone';
import styles from './channelDetail.module.css';
import rowStyles from './outputPlan.module.css';
import { TOUCH, TOUCH_INPUT } from './touch';
import { STEP_LABELS, plural } from './channelDetailLabels';
import { OutputRow } from './OutputRow';
import { isAnyStepKind, useOutputPlanReorder, usePointerMouseSensor } from './useOutputPlanReorder';

export interface OutputPlanCardProps {
  channel: ChannelDetail;
  writePending: boolean;
  onToggleStepReview: (step: StepId, mode: StepReviewMode) => void;
  onToggleOutputApprover: (target: OutputType) => void;
  onMoveOutput: (target: OutputType, direction: -1 | 1) => void;
  onRemoveOutput: (target: OutputType) => void;
  onSalvageChange: (salvage: SalvageMode) => void;
  onOpenAddOutput: () => void;
}

const SALVAGE_OPTIONS = [
  { value: 'ai', label: 'AI salvage' },
  { value: 'manual', label: 'Manual salvage' },
];

/** `@hello-pangea/dnd` drives pointer and touch drag only; keyboard drag uses the handle handler. */
const POINTER_SENSORS = [usePointerMouseSensor, useTouchSensor];

/** One Tabler `bullet` per pipeline step (`REQ-channel-030` M1). */
const STEP_BULLETS: Record<StepId, ReactNode> = {
  topic: <IconFlag size={13} />,
  investigation: <IconSearch size={13} />,
  script: <IconFileText size={13} />,
  material: <IconPackages size={13} />,
  assembly: <IconMovie size={13} />,
};

/**
 * Card 3 of the detail page (design.md → Frontend): the five pipeline steps as a vertical Mantine
 * `Timeline`, each with its review mode, its reorderable outputs, and the plan-level controls.
 *
 * The Review Map is derived from the outputs' approvers, so the per-step toggle is the single
 * control that opens or closes a gate (`REQ-channel-014` M2). Every control here starts a write and
 * is disabled while one is in flight (`REQ-channel-018` M1).
 *
 * The step item is never numbered: its `bullet` is a Tabler icon and its `title` carries the step
 * name, the output count, and the review toggle (`REQ-channel-030` M1, N1). Outputs reorder through
 * `@hello-pangea/dnd` (pointer and touch), our keyboard handler on the drag handle (`Space`/`Enter`
 * lift, arrows move, `Space`/`Enter` drop, `Escape` cancel), and the row `Menu`'s `Move up`/
 * `Move down`; fixed-step kinds stay inside their step while `'any'`-step kinds may cross
 * (`REQ-channel-030` M2, M3). Every reorder saves with `basePlan` CAS and rolls back to the server
 * order on failure (`REQ-channel-030` M4, M5).
 */
export function OutputPlanCard({
  channel,
  writePending,
  onToggleStepReview,
  onToggleOutputApprover,
  onRemoveOutput,
  onSalvageChange,
  onOpenAddOutput,
}: OutputPlanCardProps) {
  const reorder = useOutputPlanReorder(channel, writePending);
  const busy = writePending || reorder.pending;
  const draggingOutput =
    reorder.draggingId === null
      ? null
      : (reorder.types.find((output) => output.id === reorder.draggingId) ?? null);
  const crossStepDrop = draggingOutput === null || isAnyStepKind(draggingOutput.kind);

  return (
    <Card
      component="section"
      id={REVIEW_MAP_ANCHOR}
      className={rowStyles.reviewMapAnchor}
      data-testid={TID.sectionCard}
      p={{ base: 'md', sm: 'sm' }}
    >
      <Stack gap="sm">
        <VisuallyHidden aria-live="polite" aria-atomic="true">
          {reorder.announcement}
        </VisuallyHidden>

        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Group gap="sm" align="center" wrap="wrap" miw={0}>
            <Title order={2} size="h4">
              {UI.outputPlanSectionHeading.name}
            </Title>
            {channel.reviewMap.fullVibe ? (
              <Badge variant="light" color="blue" radius="sm" tt="none">
                Full vibe
              </Badge>
            ) : null}
            <Text size="xs" c="dimmed" className={styles.tabularNums}>
              {plural(
                channel.reviewMap.steps.filter((step) => step.mode === 'owner').length,
                'owner gate',
              )}
            </Text>
          </Group>

          <Group gap="sm" align="flex-end" wrap="wrap">
            <NativeSelect
              label={UI.salvageModeSelect.name}
              data={SALVAGE_OPTIONS}
              value={channel.outputPlan.salvage}
              disabled={busy}
              onChange={(event) => onSalvageChange(event.currentTarget.value as SalvageMode)}
              {...TOUCH}
              {...TOUCH_INPUT}
            />
            <Button
              variant="default"
              leftSection={<IconPlus size={16} />}
              onClick={onOpenAddOutput}
              {...TOUCH}
            >
              {UI.addOutputButton.name}
            </Button>
          </Group>
        </Group>

        {channel.planValidation.problems.length > 0 ? (
          <Group gap="xs" wrap="wrap">
            {channel.planValidation.problems.map((problem, index) => (
              <Badge
                key={`${problem.code}-${index}`}
                variant="light"
                color="red"
                radius="sm"
                tt="none"
                data-testid={TID.planProblemBadge}
                data-status="failed"
              >
                {problem.message}
              </Badge>
            ))}
          </Group>
        ) : null}

        <DragDropContext
          enableDefaultSensors={false}
          sensors={POINTER_SENSORS}
          onBeforeDragStart={(start) => reorder.onDragStart(start.draggableId)}
          onDragStart={(start) => reorder.onDragStart(start.draggableId)}
          onDragEnd={reorder.onDragEnd}
        >
          <Timeline
            bulletSize={22}
            lineWidth={2}
            classNames={{
              item: rowStyles.timelineItem,
              itemTitle: rowStyles.timelineItemTitle,
            }}
          >
            {channel.reviewMap.steps.map((stepInfo) => {
              const stepOutputs = reorder.types.filter((type) => type.step === stepInfo.step);
              return (
                <Timeline.Item
                  key={stepInfo.step}
                  data-testid={TID.stepTimelineItem(stepInfo.step)}
                  bullet={STEP_BULLETS[stepInfo.step]}
                  title={
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs" w="100%">
                      <Text fw={600} size="sm" className={styles.wrapAnywhere}>
                        {`${STEP_LABELS[stepInfo.step]} (`}
                        <Text span size="xs" c="dimmed" className={styles.tabularNums}>
                          {stepOutputs.length}
                        </Text>
                        {')'}
                      </Text>
                      <Button
                        size="xs"
                        variant={stepInfo.mode === 'owner' ? 'light' : 'default'}
                        color={stepInfo.mode === 'owner' ? 'yellow' : 'gray'}
                        // WCAG 2.5.3 label-in-name: the accessible name starts with the control's
                        // visible text (`Owner` / `Auto`) and adds what the toggle acts on, so a
                        // speech user can say what they see and a screen reader still hears the
                        // step it belongs to (`REQ-channel-014` M2, ui-checklist E3).
                        aria-label={`${UI.toggleStepReviewButton(stepInfo.step).name}: ${stepInfo.mode === 'owner' ? 'Owner' : 'Auto'}`}
                        disabled={busy}
                        onClick={() => onToggleStepReview(stepInfo.step, stepInfo.mode)}
                        {...TOUCH}
                      >
                        {stepInfo.mode === 'owner' ? 'Owner' : 'Auto'}
                      </Button>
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
                      <Stack
                        gap={4}
                        mt={4}
                        /* A step with no outputs is not a list: it holds one plain sentence, so
                           the `list` role (and the `listitem` rows a populated step has) is only
                           present once there is something to list. The droppable ref/props stay on
                           this same element either way, so a drag can still be dropped into an
                           empty step (ui-checklist E1, axe `aria-required-children`). */
                        role={stepOutputs.length === 0 ? undefined : 'list'}
                        ref={dropProvided.innerRef}
                        {...dropProvided.droppableProps}
                      >
                        {stepOutputs.length === 0 ? (
                          <Text size="sm" c="dimmed">
                            No outputs in this step
                          </Text>
                        ) : null}
                        {stepOutputs.map((output, index) => (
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
                                  reorder.focusTarget?.id === output.id
                                    ? reorder.focusTarget.seq
                                    : 0
                                }
                                busy={busy}
                                canMoveUp={reorder.canMoveUp(output)}
                                canMoveDown={reorder.canMoveDown(output)}
                                onMoveUp={() => reorder.moveUp(output)}
                                onMoveDown={() => reorder.moveDown(output)}
                                onToggleApprover={() => onToggleOutputApprover(output)}
                                onRemove={() => onRemoveOutput(output)}
                                onHandleKeyDown={(event) => reorder.onHandleKeyDown(output, event)}
                              />
                            )}
                          </Draggable>
                        ))}
                        {dropProvided.placeholder}
                      </Stack>
                    )}
                  </Droppable>
                </Timeline.Item>
              );
            })}
          </Timeline>
        </DragDropContext>
      </Stack>
    </Card>
  );
}
