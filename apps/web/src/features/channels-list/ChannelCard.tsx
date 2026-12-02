import { Badge, Group, HoverCard, Stack, Text } from '@mantine/core';
import type { ChannelSummary } from '@aio/contract';
import { ClickableCard } from '../../shared/ui/ClickableCard';
import { EntityStatusBadge, deriveChannelStatus } from '../../shared/ui/EntityStatusBadge';
import { TID } from '../../shared/ui/test-ids';
import classes from './ChannelsListPage.module.css';

export interface ChannelCardProps {
  channel: ChannelSummary;
  onSelect: (channelId: string) => void;
}

/**
 * One channel's summary card on `/channels` (REQ-channel-013.S1, REQ-channel-027.S1/S2,
 * REQ-channel-028 M3).
 *
 * The card leads with the owner's way in — the channel name — and trails with the facts that decide
 * what to do next: niche and **one** derived `EntityStatusBadge`, the same component and the same
 * status→colour map the detail header uses, so a channel can never read `Ready` on a card and
 * `Setup` in its header (REQ-channel-028 M3, N1). The status is never `Ready` when the plan was
 * refused (`REQ-channel-013` N1), and its refusal stays reachable on the badge itself.
 *
 * The card is the shared `ClickableCard` (`docs/ui-guide.md` §8): its whole surface is one pointer
 * target with a token hover/pressed/focus-visible state, and its one keyboard target is the name
 * button (`ClickableCard.Trigger`). A description truncated to two lines is the one piece of
 * secondary content on the card, so it opens its full text in a `HoverCard`
 * (`docs/ui-guide.md` §9 layer map, REQ-channel-027.S2) on hover **and on keyboard focus**, stays
 * open while the pointer moves onto the preview (WCAG 1.4.13), and closes on `Escape`.
 */
export function ChannelCard({ channel, onSelect }: ChannelCardProps): React.ReactNode {
  const status = deriveChannelStatus({
    planValid: channel.planValid,
    activity: channel.activity,
  });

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
            <EntityStatusBadge status={status} detail={channel.planRefusal} />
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
           *
           * The preview is capped to the viewport and its text wraps, so a description that is one
           * unbroken run (a pasted URL) cannot widen the floating layer and push the page sideways
           * (`classes.previewDropdown` / `classes.previewText`, ui-checklist B3/B4).
           */
          <HoverCard
            width={360}
            shadow="md"
            position="bottom-start"
            classNames={{ dropdown: classes.previewDropdown }}
            events={{ hover: true, focus: true, touch: false }}
            closeOnEscape
            transitionProps={{ duration: 0 }}
            /*
             * The target is a focusable, non-interactive piece of text (`ClickableCard.Layer`), not
             * a widget: it owns no action and opens no dialog. `@mantine/core`'s `HoverCard.Target`
             * otherwise emits `aria-haspopup`/`aria-expanded`/`aria-controls` on that element, and
             * `aria-expanded` is not allowed on a role-less `div` (axe `aria-allowed-attr`,
             * ui-checklist E1–E3). Turning the target/dropdown widget roles off keeps the preview
             * exactly as it behaves — opens on hover and on focus, stays open while hovered, closes
             * on `Escape` — while leaving the text with no invented role.
             */
            withRoles={false}
          >
            <HoverCard.Target>
              <ClickableCard.Layer data-testid={TID.channelCardDescription}>
                <Text size="sm" lineClamp={2} component="span">
                  {channel.description}
                </Text>
              </ClickableCard.Layer>
            </HoverCard.Target>
            <HoverCard.Dropdown data-testid={TID.channelCardPreview}>
              <Text size="sm" className={classes.previewText}>
                {channel.description}
              </Text>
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
