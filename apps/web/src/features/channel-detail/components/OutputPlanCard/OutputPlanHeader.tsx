import { Button, Group, Title } from '@mantine/core';
import { HandPalmIcon, PlusIcon, MagicWandIcon } from '@phosphor-icons/react';
import type { SalvageMode } from '@aio/contract';
import { InfoTip } from '../../../../shared/ui';
import { UI } from '../../../../shared/ui';
import { SegmentedControlWithTips, type SegmentedOptionItem } from './SegmentedControlWithTips';
import { ProductionPlanGuide } from './ProductionPlanGuide';
import { TOUCH } from '../../model/touch';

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
            drawerTitle="How the production plan works"
            description={<ProductionPlanGuide />}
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
