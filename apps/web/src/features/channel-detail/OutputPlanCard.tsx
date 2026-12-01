import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Card,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import type { OutputType, SalvageMode, StepId, StepReviewMode } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import { STEP_LABELS, plural } from './channelDetailLabels';
import type { ChannelDetail } from '@aio/contract';

/** Touch-target floor below `sm`, Mantine's own height above it (RULE-responsive, ui-checklist B7). */
const TOUCH = { mih: { base: 44, sm: 'auto' } } as const;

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

/**
 * Card 3 of the detail page (design.md → Frontend): the five pipeline steps, each with its review
 * mode, its outputs, and the plan-level controls.
 *
 * The Review Map is derived from the outputs' approvers, so the per-step toggle is the single
 * control that opens or closes a gate (`REQ-channel-014` M2). Every control here starts a write and
 * is disabled while one is in flight (`REQ-channel-018` M1).
 */
export function OutputPlanCard({
  channel,
  writePending,
  onToggleStepReview,
  onToggleOutputApprover,
  onMoveOutput,
  onRemoveOutput,
  onSalvageChange,
  onOpenAddOutput,
}: OutputPlanCardProps) {
  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Group gap="sm" align="center" wrap="wrap" miw={0}>
            <Title order={2} size="h4">
              {UI.outputPlanSectionHeading.name}
            </Title>
            {channel.reviewMap.fullVibe ? (
              <Badge variant="light" color="blue" radius="sm">
                Full vibe
              </Badge>
            ) : null}
            <Text size="xs" c="dimmed">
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
              disabled={writePending}
              onChange={(event) => onSalvageChange(event.currentTarget.value as SalvageMode)}
              {...TOUCH}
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
                data-testid={TID.planProblemBadge}
                data-status="failed"
              >
                {problem.message}
              </Badge>
            ))}
          </Group>
        ) : null}

        <Stack gap="sm">
          {channel.reviewMap.steps.map((stepInfo, index) => {
            const stepOutputs = channel.outputPlan.types.filter(
              (type) => type.step === stepInfo.step,
            );
            return (
              <Paper
                key={stepInfo.step}
                withBorder
                p="sm"
                radius="sm"
                data-testid={TID.stepRow(stepInfo.step)}
              >
                <Stack gap="sm">
                  <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap="xs" align="baseline" miw={0}>
                      <Text fw={600} className={styles.wrapAnywhere}>
                        {index + 1}. {STEP_LABELS[stepInfo.step]}
                      </Text>
                      <Text size="xs" c="dimmed">
                        ({stepInfo.outputCount})
                      </Text>
                    </Group>
                    <Button
                      variant={stepInfo.mode === 'owner' ? 'light' : 'default'}
                      color={stepInfo.mode === 'owner' ? 'yellow' : 'gray'}
                      aria-label={UI.toggleStepReviewButton(stepInfo.step).name}
                      disabled={writePending}
                      onClick={() => onToggleStepReview(stepInfo.step, stepInfo.mode)}
                      {...TOUCH}
                    >
                      {stepInfo.mode === 'owner' ? 'Owner' : 'Auto'}
                    </Button>
                  </Group>

                  {stepOutputs.length === 0 ? (
                    <Text size="sm" c="dimmed">
                      No outputs in this step
                    </Text>
                  ) : (
                    <Box component="ul" p={0} m={0} style={{ listStyle: 'none' }}>
                      <Stack gap="xs">
                        {stepOutputs.map((output, outputIndex) => (
                          <Box
                            component="li"
                            key={output.id}
                            data-testid={TID.outputItem}
                            style={{ listStyle: 'none' }}
                          >
                            <Group
                              justify="space-between"
                              align="center"
                              wrap="wrap"
                              gap="xs"
                              p="xs"
                            >
                              <Group gap="xs" align="center" wrap="wrap" miw={0}>
                                <Text
                                  fw={500}
                                  className={styles.wrapAnywhere}
                                  data-testid={TID.outputItemName}
                                >
                                  {output.name}
                                </Text>
                                <Badge variant="light" color="gray" radius="sm" tt="none">
                                  {output.kind}
                                </Badge>
                                <Button
                                  size="compact-xs"
                                  variant={output.approver === 'owner' ? 'light' : 'default'}
                                  color={output.approver === 'owner' ? 'yellow' : 'gray'}
                                  data-testid={TID.outputApproverButton}
                                  disabled={writePending}
                                  onClick={() => onToggleOutputApprover(output)}
                                >
                                  {output.approver === 'owner' ? 'You' : 'Agent'}
                                </Button>
                              </Group>

                              <Group gap={4} wrap="nowrap">
                                <ActionIcon
                                  variant="default"
                                  color="gray"
                                  aria-label={UI.moveOutputUpButton(output.name).name}
                                  disabled={writePending || outputIndex === 0}
                                  onClick={() => onMoveOutput(output, -1)}
                                  mih={{ base: 44, sm: 'auto' }}
                                  miw={{ base: 44, sm: 'auto' }}
                                >
                                  <IconArrowUp size={16} />
                                </ActionIcon>
                                <ActionIcon
                                  variant="default"
                                  color="gray"
                                  aria-label={UI.moveOutputDownButton(output.name).name}
                                  disabled={writePending || outputIndex === stepOutputs.length - 1}
                                  onClick={() => onMoveOutput(output, 1)}
                                  mih={{ base: 44, sm: 'auto' }}
                                  miw={{ base: 44, sm: 'auto' }}
                                >
                                  <IconArrowDown size={16} />
                                </ActionIcon>
                                <ActionIcon
                                  variant="default"
                                  color="red"
                                  aria-label={UI.removeOutputButton(output.name).name}
                                  disabled={writePending}
                                  onClick={() => onRemoveOutput(output)}
                                  mih={{ base: 44, sm: 'auto' }}
                                  miw={{ base: 44, sm: 'auto' }}
                                >
                                  <IconTrash size={16} />
                                </ActionIcon>
                              </Group>
                            </Group>
                          </Box>
                        ))}
                      </Stack>
                    </Box>
                  )}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      </Stack>
    </Card>
  );
}
