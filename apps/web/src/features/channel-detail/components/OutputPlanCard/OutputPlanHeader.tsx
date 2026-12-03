import { Button, Group, Text, Title } from '@mantine/core';
import { useId } from '@mantine/hooks';
import { IconHandStop, IconPlus, IconWand } from '@tabler/icons-react';
import type { SalvageMode } from '@aio/contract';
import { InfoTip } from '../../../../shared/ui';
import { UI } from '../../../../shared/ui';
import { plural, reviewPausesSummary } from '../../model/channelDetailLabels';
import { SegmentedControlWithTips, type SegmentedOptionItem } from './SegmentedControlWithTips';
import { TOUCH } from '../../model/touch';
import rowStyles from './outputPlan.module.css';

const PRODUCTION_PLAN_INFO =
  "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.";

export function OutputPlanHeader({
  salvage,
  outputCount,
  reviewPauseCount,
  busy,
  onSalvageChange,
  onOpenAddOutput,
}: {
  salvage: SalvageMode;
  outputCount: number;
  reviewPauseCount: number;
  busy: boolean;
  onSalvageChange: (salvage: SalvageMode) => void;
  onOpenAddOutput: () => void;
}) {
  const salvageLabelId = useId();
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
    <Group justify="space-between" align="center" wrap="wrap" gap="sm">
      <Group gap="md" align="center" wrap="wrap" miw={0}>
        <Group gap="xs" align="center" wrap="wrap" miw={0}>
          <Title order={2}>{UI.outputPlanSectionHeading.name}</Title>
          <InfoTip subject="the production plan" description={PRODUCTION_PLAN_INFO} />
          <Text size="xs" c="dimmed" className={rowStyles.tabularNums}>
            {`${plural(outputCount, 'output')} · ${reviewPausesSummary(reviewPauseCount)}`}
          </Text>
        </Group>

        <Group gap="xs" align="center" wrap="wrap">
          <Text id={salvageLabelId} size="sm" c="dimmed">
            If an output fails its checks
          </Text>
          <SegmentedControlWithTips
            value={salvage}
            disabled={busy}
            ariaLabelledBy={salvageLabelId}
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
        leftSection={<IconPlus size={16} stroke={1.75} />}
        onClick={onOpenAddOutput}
        disabled={busy}
        {...TOUCH}
      >
        {UI.addOutputButton.name}
      </Button>
    </Group>
  );
}
