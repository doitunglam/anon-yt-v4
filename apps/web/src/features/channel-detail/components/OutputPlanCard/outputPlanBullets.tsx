import type { ReactNode } from 'react';
import {
  FastForwardIcon,
  FileTextIcon,
  FlagIcon,
  FilmSlateIcon,
  HandPalmIcon,
  ScissorsIcon,
  MagnifyingGlassIcon,
} from '@phosphor-icons/react';
import type { StepId } from '@aio/contract';
import { TID } from '../../../../shared/ui';
import rowStyles from './outputPlan.module.css';

/** One Phosphor `bullet` per pipeline step (`REQ-channel-030` M1, `RULE-align`). */
export const STEP_BULLETS: Record<StepId, ReactNode> = {
  topic: <FlagIcon size={16} />,
  investigation: <MagnifyingGlassIcon size={16} />,
  script: <FileTextIcon size={16} />,
  material: <ScissorsIcon size={16} />,
  assembly: <FilmSlateIcon size={16} />,
};

/** Warning icon shown before `Pause for review` when a step gate is paused (`D17`). */
export const STEP_GATE_PAUSE_ICON: ReactNode = (
  <HandPalmIcon
    key="pause"
    size={16}
    aria-hidden="true"
    data-testid={TID.stepGateIcon}
    className={rowStyles.stepGateIcon}
  />
);

/** Icon shown before `Pause for review` when the step flows on; same 16px box as the pause icon so the label never shifts. */
export const STEP_GATE_FLOW_ICON: ReactNode = (
  <FastForwardIcon
    key="flow"
    size={16}
    aria-hidden="true"
    data-testid={TID.stepGateIcon}
    className={rowStyles.stepGateIcon}
  />
);
