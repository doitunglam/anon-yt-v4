import type { ReactNode } from 'react';
import { Group, SegmentedControl, Text } from '@mantine/core';
import rowStyles from './outputPlan.module.css';

export interface SegmentedOptionItem {
  value: string;
  label: string;
  icon: ReactNode;
  tip?: string;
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
 * Mantine `SegmentedControl` with zero transition duration (D1/D2: no hover tooltips or motion).
 */
export function SegmentedControlWithTips({
  value,
  disabled,
  ariaLabel,
  ariaLabelledBy,
  options,
  onChange,
}: SegmentedControlWithTipsProps) {
  return (
    <SegmentedControl
      size="xs"
      transitionDuration={0}
      onFocusCapture={(event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement) {
          target.nextElementSibling?.scrollIntoView({ block: 'nearest' });
        }
      }}
      disabled={disabled}
      value={value}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      classNames={{
        root: rowStyles.segmentedRoot,
        label: rowStyles.segmentedLabel,
      }}
      onChange={onChange}
      data={options.map((option) => ({
        value: option.value,
        label: (
          <Group gap={4} wrap="nowrap" align="center">
            {option.icon}
            <Text component="span" size="xs" fw={500} inherit>
              {option.label}
            </Text>
          </Group>
        ),
      }))}
    />
  );
}
