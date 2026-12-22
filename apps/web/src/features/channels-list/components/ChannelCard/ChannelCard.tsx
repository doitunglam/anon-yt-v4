import type { ReactNode } from 'react';
import { ChartLineIcon, FlaskIcon, type Icon as PhosphorIcon } from '@phosphor-icons/react';
import type { ChannelSummary, NicheId } from '@aio/contract';
import {
  CategoryText,
  EntityCard,
  EntityStatusBadge,
  TID,
  deriveChannelStatus,
} from '../../../../shared/ui';

const NICHE_META: Record<NicheId, { label: string; icon: PhosphorIcon }> = {
  finance: { label: 'Finance', icon: ChartLineIcon },
  custom: { label: 'Custom', icon: FlaskIcon },
};

function channelInitials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return letters || 'CH';
}

export interface ChannelCardProps {
  channel: ChannelSummary;
  onSelect: (channelId: string) => void;
}

/**
 * One Studio desk channel card on `/channels` (`REQ-channel-013.S1`, `REQ-channel-027.S2`,
 * `REQ-channel-028`, `REQ-channel-036.S1`, `REQ-channel-037.S1`, D1/D3/D6).
 */
export function ChannelCard({ channel, onSelect }: ChannelCardProps): ReactNode {
  const status = deriveChannelStatus({
    planValid: channel.planValid,
    activity: channel.activity,
  });
  const niche = NICHE_META[channel.niche];

  return (
    <EntityCard
      title={channel.name}
      initials={channelInitials(channel.name)}
      status={<EntityStatusBadge status={status} detail={channel.planRefusal} />}
      description={channel.description}
      meta={
        <CategoryText icon={niche.icon} gap={6}>
          {niche.label}
        </CategoryText>
      }
      onOpen={() => onSelect(channel.id)}
      testId={TID.channelCard}
      descriptionTestId={TID.channelCardDescription}
      metaTestId={TID.channelCardMeta}
    />
  );
}
