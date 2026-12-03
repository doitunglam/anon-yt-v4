import type { ReactNode } from 'react';
import { Avatar, Group, Text, type SelectProps } from '@mantine/core';
import { IconRobot, IconUser } from '@tabler/icons-react';
import type { FieldFilledBy } from '@aio/contract';

/**
 * The actor avatar of `ActorChip` (`RULE-token-forms`): `You` a filled ink circle, `Agent` an
 * outlined one, so the editor's `Filled by` reads in the same forms as the read view.
 */
export function ActorAvatar({ filledBy }: { filledBy: FieldFilledBy }): ReactNode {
  const you = filledBy === 'owner';
  return (
    <Avatar
      size={20}
      radius="xl"
      variant={you ? 'filled' : 'outline'}
      color={you ? 'dark' : 'gray'}
      {...(you ? { bg: 'var(--mantine-color-text)', c: 'var(--mantine-color-body)' } : {})}
      aria-hidden
    >
      {you ? <IconUser size={12} stroke={2} /> : <IconRobot size={12} stroke={1.75} />}
    </Avatar>
  );
}

export const renderFilledByOption: SelectProps['renderOption'] = ({ option }) => (
  <Group gap="xs" wrap="nowrap">
    <ActorAvatar filledBy={option.value as FieldFilledBy} />
    <Text component="span" size="sm">
      {option.label}
    </Text>
  </Group>
);
