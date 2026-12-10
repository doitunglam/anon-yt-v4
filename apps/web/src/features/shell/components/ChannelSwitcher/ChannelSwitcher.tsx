import type { ReactNode } from 'react';
import { Box, Select, Skeleton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import type { ChannelSummary } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import {
  CHANNEL_SWITCHER_NAME,
  CHANNEL_SWITCHER_PLACEHOLDER,
  storeChannelChoice,
} from '../../model/channelChoice';
import classes from './ChannelSwitcher.module.css';

export interface ChannelSwitcherProps {
  /** The channel the header shows: the route's, else the restored pick (`REQ-channel-026.S11`). */
  currentChannelId: string | null;
  /** Where a pick goes (`REQ-channel-026.S10`); the shell maps it through `channelHrefFor`. */
  onSelectChannel: (channelId: string) => void;
}

/**
 * The searchable channel dropdown in the `AppShell` header, right of the brand (`REQ-channel-026`
 * S9/S10, D15, `docs/ui-guide.md` §5 & §12.6).
 *
 * A stock Mantine `Select` (`RULE-mantine-only`), fed by `orpc.channels.list` (`RULE-orpc-query`),
 * so typing filters, `Enter`/arrows select and `Escape` closes it for free.
 *
 * A skeleton holds its place while the channel list loads. Once loaded, the switcher supports
 * keyboard operation (`REQ-channel-026.S12`) and is disabled for an empty list or failed read
 * (`REQ-channel-026.S13`).
 *
 * A pick is persisted before it navigates, so reloading the page it opened restores it
 * (`REQ-channel-026.S11`).
 */
export function ChannelSwitcher({
  currentChannelId,
  onSelectChannel,
}: ChannelSwitcherProps): ReactNode {
  const { orpc } = useApi();
  const channelsQuery = useQuery(orpc.channels.list.queryOptions());
  const channels: ReadonlyArray<ChannelSummary> = channelsQuery.data ?? [];

  if (channelsQuery.isPending) {
    return (
      <Box className={classes.frame}>
        <Skeleton className={classes.skeleton} radius="md" aria-hidden />
      </Box>
    );
  }

  const data = channels.map((channel) => ({ value: channel.id, label: channel.name }));

  return (
    <Box className={classes.frame}>
      <Select
        data={data}
        value={currentChannelId}
        placeholder={CHANNEL_SWITCHER_PLACEHOLDER}
        aria-label={CHANNEL_SWITCHER_NAME}
        searchable
        allowDeselect={false}
        // Focus alone never opens the list: the owner reaches the control with `Tab` and opens it
        // with `Enter`/`Space` or a tap (`REQ-channel-026.S12`).
        openOnFocus={false}
        disabled={channels.length === 0}
        nothingFoundMessage="No channel by that name"
        comboboxProps={{ width: 280, position: 'bottom-start' }}
        classNames={{ input: classes.input }}
        onChange={(value) => {
          if (!value) return;
          storeChannelChoice(value);
          onSelectChannel(value);
        }}
      />
    </Box>
  );
}
