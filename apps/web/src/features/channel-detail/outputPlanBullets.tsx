import type { ReactNode } from 'react';
import { IconFileText, IconFlag, IconMovie, IconScissors, IconSearch } from '@tabler/icons-react';
import type { StepId } from '@aio/contract';

/** One Tabler `bullet` per pipeline step (`REQ-channel-030` M1, `RULE-align`). */
export const STEP_BULLETS: Record<StepId, ReactNode> = {
  topic: <IconFlag size={16} stroke={1.75} />,
  investigation: <IconSearch size={16} stroke={1.75} />,
  script: <IconFileText size={16} stroke={1.75} />,
  material: <IconScissors size={16} stroke={1.75} />,
  assembly: <IconMovie size={16} stroke={1.75} />,
};
