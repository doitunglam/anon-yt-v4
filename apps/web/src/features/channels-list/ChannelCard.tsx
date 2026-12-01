import { Badge, Group, HoverCard, Stack, Text } from '@mantine/core';
import type { ChannelSummary } from '@aio/contract';
import { ClickableCard } from '../../shared/ui/ClickableCard';
import { TID } from '../../shared/ui/test-ids';
import classes from './ChannelsListPage.module.css';

export interface ChannelCardProps {
  channel: ChannelSummary;
  onSelect: (channelId: string) => void;
}

/**
 * One channel's summary card on `/channels` (REQ-channel-013.S1, REQ-channel-027.S1/S2).
 *
 * The card leads with the owner's way in — the channel name — and trails with the facts that
 * decide what to do next: niche, plan readiness (never `Ready` when the plan is refused,
 * REQ-channel-013.N1) and whether production is waiting for the owner. The meta row is one
 * identity (`TID.channelCardMeta`) so a reader takes the four counts as one run.
 *
 * The card is the shared `ClickableCard` (`docs/ui-guide.md` §8): its whole surface is one pointer
 * target with a token hover/pressed/focus-visible state, and its one keyboard target is the name
 * button (`ClickableCard.Trigger`). A description truncated to two lines is the one piece of
 * secondary content on the card, so it opens its full text in a `HoverCard`
 * (`docs/ui-guide.md` §9 layer map, REQ-channel-027.S2) on hover **and on keyboard focus**, stays
 * open while the pointer moves onto the preview (WCAG 1.4.13), and closes on `Escape`.
 */
export function ChannelCard({ channel, onSelect }: ChannelCardProps): React.ReactNode {
  const readiness = channel.planValid ? 'Ready' : (channel.planRefusal ?? 'Incomplete');

  return (
    <ClickableCard component="article" data-testid={TID.channelCard}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <ClickableCard.Trigger
            fw={600}
            miw={{ base: 44, sm: 0 }}
            className={classes.nameLabel}
            onClick={() => onSelect(channel.id)}
          >
            {channel.name}
          </ClickableCard.Trigger>
          <Group gap={6} wrap="wrap">
            <Badge variant="light" color="gray" tt="none">
              {channel.niche}
            </Badge>
            <Badge variant="light" color={channel.planValid ? 'teal' : 'red'} tt="none">
              {readiness}
            </Badge>
            <Badge variant="light" color={channel.activity.producing ? 'blue' : 'gray'} tt="none">
              {channel.activity.producing
                ? `Producing (${channel.activity.waitingCount} waiting)`
                : 'Idle'}
            </Badge>
          </Group>
        </Group>

        {channel.description ? (
          /*
           * A truncated description is the card's one piece of secondary content, so its full text
           * opens in the `HoverCard` (docs/ui-guide.md §9 layer map, REQ-channel-027.S2): on hover
           * and on keyboard focus, hoverable while the pointer is on the preview, and dismissed
           * with `Escape`. `events` keeps the layer's stock focus activation on, which is what makes
           * `Tab` to the trigger open the same preview a hover does (WCAG 2.2 SC 1.4.13, ui-checklist
           * E6). The transition is dropped so the text a reader asked for is readable at the instant
           * it opens rather than fading in behind a 150 ms opacity ramp.
           *
           * The trigger is a focusable element, not a button: it opens a read-only preview and owns
           * no action, so the card keeps exactly one button (its name trigger) and a touch tap falls
           * through to that trigger, which leads to the detail page where the full description is
           * always readable (`docs/ui-guide.md` §9 "Hover layers on touch").
           */
          <HoverCard
            width={360}
            shadow="md"
            position="bottom-start"
            events={{ hover: true, focus: true, touch: false }}
            closeOnEscape
            transitionProps={{ duration: 0 }}
          >
            <HoverCard.Target>
              <ClickableCard.Layer data-testid={TID.channelCardDescription}>
                <Text size="sm" lineClamp={2} component="span">
                  {channel.description}
                </Text>
              </ClickableCard.Layer>
            </HoverCard.Target>
            <HoverCard.Dropdown data-testid={TID.channelCardPreview}>
              <Text size="sm">{channel.description}</Text>
            </HoverCard.Dropdown>
          </HoverCard>
        ) : null}

        <Group gap="md" wrap="wrap" data-testid={TID.channelCardMeta}>
          <Text size="xs" c="dimmed" className={classes.tabularNums}>
            {channel.outputCount} outputs
          </Text>
          <Text size="xs" c="dimmed" className={classes.tabularNums}>
            {channel.fullVibe
              ? 'Full vibe'
              : `${channel.ownerGateCount} owner gate${channel.ownerGateCount === 1 ? '' : 's'}`}
          </Text>
          <Text size="xs" c="dimmed" className={classes.tabularNums}>
            {channel.fieldCount} field{channel.fieldCount === 1 ? '' : 's'}
          </Text>
          <Text size="xs" c="dimmed">
            {channel.language}
          </Text>
        </Group>
      </Stack>
    </ClickableCard>
  );
}
