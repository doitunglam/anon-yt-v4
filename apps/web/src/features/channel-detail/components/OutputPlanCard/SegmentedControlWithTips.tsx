import { useRef, useState, type ReactNode } from 'react';
import { Box, Group, SegmentedControl, Text, Tooltip } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import rowStyles from './outputPlan.module.css';

const TOOLTIP_EVENTS = { hover: true, focus: true, touch: true } as const;

export interface SegmentedOptionItem {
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
export function SegmentedControlWithTips({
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
          // Mantine's radio is visually hidden, so the browser can scroll its zero-sized box into
          // view while leaving the visible, 44px label below the viewport on a phone.
          event.target.labels?.[0]?.scrollIntoView?.({ block: 'nearest' });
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
