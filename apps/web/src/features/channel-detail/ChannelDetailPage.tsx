import type { ReactNode } from 'react';

export interface ChannelDetailPageProps {
  channelId: string;
  onDeleted?: () => void;
}

export function ChannelDetailPage(_props: ChannelDetailPageProps): ReactNode {
  throw new Error('NotImplemented');
}
