import { ChannelSeriesSection } from '../../components/ChannelSeriesSection';

/** Red-phase bridge until the list page replaces the channel section. */
export function SeriesListPage({
  channelId,
  onSelectSeries,
}: {
  channelId: string;
  onSelectSeries?: (id: string) => void;
}) {
  return <ChannelSeriesSection channelId={channelId} onSelectSeries={onSelectSeries} />;
}
