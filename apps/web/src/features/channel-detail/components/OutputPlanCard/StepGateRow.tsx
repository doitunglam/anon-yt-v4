import { Box, Group, Switch, Text, Tooltip } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { TID } from '../../../../shared/ui';
import { STEP_GATE_FLOW_ICON, STEP_GATE_PAUSE_ICON } from './outputPlanBullets';
import rowStyles from './outputPlan.module.css';

export const STEP_GATE_TEXT = {
  flow: 'Continues automatically',
  pause: 'Pauses for your review',
} as const;

export interface StepGateRowProps {
  paused: boolean;
  disabled?: boolean;
  /** Accessible switch name, e.g. `Pause after Script for review`. */
  ariaLabel: string;
  /** Consequence sentence shown in the tooltip; omit for no tooltip. */
  consequence?: string;
  onToggle: () => void;
  /** Test ids are only set on the real plan rows, not on the guide's demo row. */
  withTestIds?: boolean;
}

/**
 * The bottom-of-step review gate (`D17`): switch + icon + label at the left, then a rule to the
 * right edge. Off = dashed neutral rule, `FastForward` icon, `Continues automatically`; on = a
 * solid yellow rule drawn in by a `scaleX` transform, `HandPalm` icon, `Pauses for your review`.
 * Both labels share one grid cell so the row never shifts between states.
 */
export function StepGateRow({
  paused,
  disabled,
  ariaLabel,
  consequence,
  onToggle,
  withTestIds = true,
}: StepGateRowProps) {
  const state = paused ? 'pause' : 'flow';
  const previous = useRef(paused);
  const [animated, setAnimated] = useState(false);
  useEffect(() => {
    if (previous.current !== paused) {
      previous.current = paused;
      setAnimated(true);
    }
  }, [paused]);
  const control = (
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
          {paused ? STEP_GATE_PAUSE_ICON : STEP_GATE_FLOW_ICON}
          <Text component="span" size="sm" className={rowStyles.stepGateLabelStack}>
            <Box
              component="span"
              className={rowStyles.stepGateLabelText}
              data-role="flow"
              aria-hidden={paused}
            >
              <Box component="span" visibleFrom="sm">
                {STEP_GATE_TEXT.flow}
              </Box>
              <Box component="span" hiddenFrom="sm">
                Continues
              </Box>
            </Box>
            <Box
              component="span"
              className={rowStyles.stepGateLabelText}
              data-role="pause"
              aria-hidden={!paused}
            >
              <Box component="span" visibleFrom="sm">
                {STEP_GATE_TEXT.pause}
              </Box>
              <Box component="span" hiddenFrom="sm">
                Pauses here
              </Box>
            </Box>
          </Text>
        </Group>
      }
      aria-label={ariaLabel}
      checked={paused}
      disabled={disabled}
      className={rowStyles.stepGateSwitch}
      classNames={{
        body: rowStyles.stepGateSwitchBody,
        label: rowStyles.stepGateSwitchLabel,
        input: rowStyles.stepGateSwitchInput,
      }}
      onChange={onToggle}
    />
  );

  return (
    <Box
      className={rowStyles.stepGateRow}
      data-testid={withTestIds ? TID.stepGateRow : undefined}
      data-gate={state}
      data-animated={animated || undefined}
    >
      {consequence ? (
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
          {control}
        </Tooltip>
      ) : (
        control
      )}
      <Box
        aria-hidden="true"
        data-testid={withTestIds ? TID.stepGateRule : undefined}
        className={rowStyles.stepGateRule}
      />
    </Box>
  );
}
