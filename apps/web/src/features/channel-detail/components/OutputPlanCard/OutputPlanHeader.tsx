import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { HandPalmIcon, PlusIcon, MagicWandIcon } from '@phosphor-icons/react';
import type { SalvageMode } from '@aio/contract';
import { InfoTip } from '../../../../shared/ui';
import { UI } from '../../../../shared/ui';
import { SegmentedControlWithTips, type SegmentedOptionItem } from './SegmentedControlWithTips';
import { TOUCH } from '../../model/touch';

const PRODUCTION_PLAN_INFO =
  "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.";

export function OutputPlanHeader({
  salvage,
  busy,
  onSalvageChange,
  onOpenAddOutput,
}: {
  salvage: SalvageMode;
  busy: boolean;
  onSalvageChange: (salvage: SalvageMode) => void;
  onOpenAddOutput: () => void;
}) {
  const salvageOptions: readonly SegmentedOptionItem[] = [
    {
      value: 'ai',
      label: 'AI repairs it',
      icon: <MagicWandIcon size={14} aria-hidden />,
      tip: 'An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails.',
    },
    {
      value: 'manual',
      label: 'I fix it',
      icon: <HandPalmIcon size={14} aria-hidden />,
      tip: 'The episode stops and waits for you to fix the output by hand.',
    },
  ];
  return (
    <Group justify="space-between" align="center" wrap="wrap" gap="sm">
      <Group gap="md" align="center" wrap="wrap" miw={0}>
        <Group gap="xs" align="center" wrap="wrap" miw={0}>
          <Title order={2}>{UI.outputPlanSectionHeading.name}</Title>
          <InfoTip
            subject="the production plan"
            mode="drawer"
            description={
              <Stack gap="sm">
                <Text size="sm">{PRODUCTION_PLAN_INFO}</Text>
                <Text size="sm">You / Agent = who signs off on the output</Text>
                <Text size="sm">
                  Pause for review (at the bottom of each step) = solid yellow line means the
                  pipeline waits for your review after that step; dashed line continues
                  automatically
                </Text>
                <Text size="sm">
                  If an output fails its checks, choose whether an agent repairs it or you fix it.
                </Text>
              </Stack>
            }
          />
        </Group>
        <Group gap="xs" align="center" wrap="wrap">
          <SegmentedControlWithTips
            value={salvage}
            disabled={busy}
            ariaLabel="Failed output handling"
            options={salvageOptions}
            onChange={(next) => {
              if (next !== salvage) {
                onSalvageChange(next as SalvageMode);
              }
            }}
          />
        </Group>
      </Group>

      <Button
        variant="default"
        leftSection={<PlusIcon size={16} />}
        onClick={onOpenAddOutput}
        disabled={busy}
        {...TOUCH}
      >
        {UI.addOutputButton.name}
      </Button>
    </Group>
  );
}
