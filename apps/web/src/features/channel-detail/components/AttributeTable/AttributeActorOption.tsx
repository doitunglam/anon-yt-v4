import type { ReactNode } from 'react';
import type { SelectProps } from '@mantine/core';
import type { FieldFilledBy } from '@aio/contract';
import { ActorChip } from '../../../../shared/ui';

/**
 * The actor avatar of `ActorChip` (`RULE-token-forms`): `You` a filled ink circle, `Agent` an
 * outlined one, so the editor's `Filled by` reads in the same forms as the read view.
 */
export function ActorAvatar({ filledBy }: { filledBy: FieldFilledBy }): ReactNode {
  return <ActorChip actor={filledBy === 'owner' ? 'you' : 'agent'} />;
}

export const renderFilledByOption: SelectProps['renderOption'] = ({ option }) => (
  <ActorAvatar filledBy={option.value as FieldFilledBy} />
);
