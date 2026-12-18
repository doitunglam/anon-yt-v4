import { describe, expect, it } from 'vitest';
import {
  channelHref,
  channelIdOf,
  episodeDetailHref,
  isEpisodeRoute,
  isPlaybookRoute,
  isSeriesRoute,
  isSettingsRoute,
  playbookDetailHref,
  playbookListHref,
  seriesDetailHref,
  seriesListHref,
  settingsHref,
} from './index';

describe('shared/navigation', () => {
  it('builds channel, series, playbook, episode, and settings hrefs with encoding', () => {
    expect(channelHref('ch 1')).toBe('/channels/ch%201');
    expect(seriesListHref('ch_1')).toBe('/channels/ch_1/series');
    expect(seriesDetailHref('ch_1', 'ser 2')).toBe('/channels/ch_1/series/ser%202');
    expect(playbookListHref()).toBe('/playbook');
    expect(playbookDetailHref('move 1')).toBe('/playbook/move%201');
    expect(episodeDetailHref('ep_1')).toBe('/episodes/ep_1');
    expect(episodeDetailHref('ep 1/2')).toBe('/episodes/ep%201%2F2');
    expect(settingsHref()).toBe('/settings');
  });

  it('extracts channelIdOf and matches route predicates', () => {
    expect(channelIdOf('/channels/ch%201/series')).toBe('ch 1');
    expect(channelIdOf('/episodes/ep_1')).toBeNull();
    expect(channelIdOf('/settings')).toBeNull();

    expect(isSeriesRoute('/channels/ch_1/series')).toBe(true);
    expect(isSeriesRoute('/channels/ch_1/series/ser_1')).toBe(true);
    expect(isSeriesRoute('/channels/ch_1')).toBe(false);

    expect(isPlaybookRoute('/playbook')).toBe(true);
    expect(isPlaybookRoute('/playbook/move_1')).toBe(true);
    expect(isPlaybookRoute('/settings')).toBe(false);

    expect(isEpisodeRoute('/episodes/ep_1')).toBe(true);
    expect(isEpisodeRoute('/episodes/ep_1/')).toBe(true);
    expect(isEpisodeRoute('/episodes')).toBe(false);
    expect(isEpisodeRoute('/channels/ch_1')).toBe(false);

    expect(isSettingsRoute('/settings')).toBe(true);
    expect(isSettingsRoute('/settings/')).toBe(true);
    expect(isSettingsRoute('/settings-other')).toBe(false);
    expect(isSettingsRoute('/episodes/ep_1')).toBe(false);
  });
});
