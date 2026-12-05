import type { ReactNode } from 'react';
import {
  FileTextIcon,
  FlagIcon,
  FilmSlateIcon,
  ScissorsIcon,
  MagnifyingGlassIcon,
} from '@phosphor-icons/react';
import type { StepId } from '@aio/contract';

/** One Phosphor `bullet` per pipeline step (`REQ-channel-030` M1, `RULE-align`). */
export const STEP_BULLETS: Record<StepId, ReactNode> = {
  topic: <FlagIcon size={16} />,
  investigation: <MagnifyingGlassIcon size={16} />,
  script: <FileTextIcon size={16} />,
  material: <ScissorsIcon size={16} />,
  assembly: <FilmSlateIcon size={16} />,
};
