import type { ReactNode } from 'react';

export interface ChannelsListPageProps {
  onSelectChannel?: (channelId: string) => void;
  onChannelCreated?: (channelId: string) => void;
}

export function ChannelsListPage(_props: ChannelsListPageProps): ReactNode {
  throw new Error('NotImplemented');
}
