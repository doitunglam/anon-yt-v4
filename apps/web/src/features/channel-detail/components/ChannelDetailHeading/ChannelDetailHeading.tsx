import type { ReactNode } from 'react';
import { VisuallyHidden } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useApi } from '../../../../shared/api';

export interface ChannelDetailHeadingProps {
  channelId: string;
  /** The channel's name when the caller already has it, so the heading never waits on a read. */
  channelName?: string;
}

/**
 * The channel detail page's one `<h1>` (`REQ-channel-026.S9`, D15, `docs/ui-guide.md` §12.6).
 *
 * The header switcher already shows the channel name, so the page's own heading states it once for
 * assistive technology and search engines only: a `VisuallyHidden` `h1` rendered by the route
 * composition, never a second visible title under the header. It reads the same `orpc.channels.get`
 * query the page reads, so the shell's cache answers it instead of a second request
 * (`RULE-orpc-query`).
 *
 * `position: absolute` is passed explicitly as well as coming from Mantine's own `VisuallyHidden`
 * rule: a headless render has no stylesheet to rely on, and the heading must still be out of flow
 * (the route's content owns the viewport).
 */
export function ChannelDetailHeading({
  channelId,
  channelName,
}: ChannelDetailHeadingProps): ReactNode {
  const { orpc } = useApi();
  const channelQuery = useQuery(orpc.channels.get.queryOptions({ input: { channelId } }));
  const name = channelName ?? channelQuery.data?.name;
  if (!name) return null;

  return (
    <VisuallyHidden
      component="h1"
      ff="var(--mantine-font-family-headings)"
      styles={{ root: { position: 'absolute' } }}
    >
      {name}
    </VisuallyHidden>
  );
}
