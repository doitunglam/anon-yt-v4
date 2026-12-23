import { useEffect, useMemo } from 'react';
import {
  AppShell,
  Anchor,
  Burger,
  Container,
  Group,
  NavLink,
  Stack,
  ThemeIcon,
} from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import { BookOpenIcon, FilmSlateIcon, GearIcon, PulseIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { createRootRoute, Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  AskAssistantButton,
  AssistantPanel,
  ProposedBadge,
  closeAssistant,
  openAssistant,
  selectAssistantItem,
  useAssistantUi,
  type AssistantApi,
  type OpenProposalSummaryValue,
} from '../features/assistant-panel';
import {
  ChannelSwitcher,
  SeriesNavRow,
  channelHrefFor,
  channelIdOf,
  isSeriesRoute,
  useCurrentChannel,
} from '../features/shell';
import { assistantStreamPort, useApi } from '../shared/api';
import { useCurrentAssistantItem } from '../shared/assistant/item-registry';
import type { AssistantItemSelection } from '../shared/assistant/types';
import { isSettingsRoute } from '../shared/navigation';
import { ColorSchemeToggle } from '../shared/ui/theme/ColorSchemeToggle';
import themeClasses from '../shared/ui/theme/theme.module.css';
import { TID, UI } from '../shared/ui/lib/test-ids';
import classes from './__root.module.css';

export const Route = createRootRoute({
  component: RootLayout,
});

/**
 * The panel's port over the contract client: HTTP procedures as-is, and `assistant.stream` on the
 * one oRPC WebSocket (REQ-ai-support-002 M2, N1). The clients speak oRPC's inferred types; the
 * panel only needs the subset in `AssistantApi`.
 *
 * The port is memoized on the client: the panel's thread read re-runs whenever its `api` identity
 * changes, so a fresh object per render would re-read the server in a loop.
 */
function useAssistantApi(): AssistantApi {
  const { client } = useApi();
  return useMemo<AssistantApi>(
    () =>
      ({
        getThread: (input) => client.assistant.getThread(input),
        sendMessage: (input) => client.assistant.sendMessage(input),
        cancelTurn: (input) => client.assistant.cancelTurn(input),
        steerTurn: (input) => client.assistant.steerTurn(input),
        applyProposal: (input) => client.assistant.applyProposal(input),
        discardProposal: (input) => client.assistant.discardProposal(input),
        undoAction: (input) => client.assistant.undoAction(input),
        stream: (input, options) => assistantStreamPort.stream(input, options),
      }) as AssistantApi,
    [client],
  );
}

/** The routes the shell's navigation links stand for. */
const ROUTES = {
  channels: '/channels',
  series: '/channels/$channelId/series',
  playbook: '/playbook',
  jobs: '/',
  settings: '/settings',
} as const;

interface ItemProposalsProps {
  item: AssistantItemSelection;
}

/** The current item's open proposals, above the page; it takes no space when there are none. */
function ItemProposals({ item }: ItemProposalsProps) {
  const { orpc } = useApi();
  const openProposals = useQuery(
    orpc.assistant.listOpenProposals.queryOptions({
      input: { itemKind: item.kind, itemId: item.id },
    }),
  );

  const summaries: OpenProposalSummaryValue[] = (openProposals.data?.proposals ?? []).map(
    (proposal) => ({
      proposalId: proposal.proposalId,
      threadId: proposal.threadId,
      item: proposal.item,
      labels: proposal.labels,
      actionCount: proposal.actionCount,
    }),
  );

  if (summaries.length === 0) return null;

  return (
    <Group gap="sm" wrap="wrap" mb="md" align="center">
      <ProposedBadge
        itemId={item.id}
        proposals={summaries}
        onOpenInAssistant={(targetThreadId) => openAssistant(item, '', targetThreadId)}
      />
    </Group>
  );
}

function RootLayout() {
  const [navbarOpened, navbar] = useDisclosure(false);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // One nav entry owns a family of routes: `/channels` and every channel under it except the
  // Series pages, and the jobs list (`/`) plus `/jobs` and every job under it are each one
  // destination. Series owns its own row (REQ-series-ui-001), active on the list and the detail
  // (D15/phase-2 answer 1: it is the way back from a series).
  const seriesActive = isSeriesRoute(pathname);
  const channelsActive = pathname.startsWith(ROUTES.channels) && !seriesActive;
  const playbookActive = pathname.startsWith(ROUTES.playbook);
  const jobsActive = pathname === ROUTES.jobs || pathname.startsWith('/jobs');
  const settingsActive = isSettingsRoute(pathname);
  // D15: the switcher is the header's identity control on every route. Its rules live in the shell
  // feature so phase 2's Series sidebar row reads the same "current channel" (`useCurrentChannel`).
  const { currentChannelId, currentChannel, episodeTitle } = useCurrentChannel();
  const routeChannelId = channelIdOf(pathname);
  const jobId = /^\/jobs\/([^/]+)/.exec(pathname)?.[1];
  const titleSubject =
    episodeTitle ??
    (routeChannelId
      ? (currentChannel?.name ?? routeChannelId)
      : jobId
        ? 'Job'
        : playbookActive
          ? 'Playbook'
          : settingsActive
            ? 'Production settings'
            : channelsActive
              ? 'Channels'
              : 'Jobs');
  useEffect(() => {
    document.title = `${titleSubject} — All-in-One Studio`;
  }, [titleSubject]);

  // `Escape` closes the mobile drawer and the burger keeps focus, like any Mantine layer
  // (docs/ui-guide.md §6 Accessibility). `useHotkeys` covers the case where focus is on the page
  // behind the drawer — including inside a form field, so it ignores no element tags — and never
  // swallows the key, so a `Modal` or `Popover` above the shell still closes on the same press.
  useHotkeys([['Escape', () => navbar.close(), { preventDefault: false }]], []);

  const closeOnMobile = () => navbar.close();

  // The Series row links to the current channel's list (`REQ-series-ui-001.S4`); with no channel
  // selected it is disabled and its focus-reachable tooltip says why (`.S3`, `RULE-hover-feedback`).
  const seriesDisabled = currentChannelId === null;
  const seriesHref = currentChannelId
    ? `/channels/${encodeURIComponent(currentChannelId)}/series`
    : ROUTES.channels;

  const { orpc } = useApi();
  const api = useAssistantApi();
  const item = useCurrentAssistantItem();
  const assistantOpen = useAssistantUi().open;
  const hasAssistantQueries = Boolean(orpc.assistant?.listOpenProposals);
  // The open assistant follows the owner from item to item; a page without one keeps the last.
  useEffect(() => {
    if (assistantOpen && item !== null) selectAssistantItem(item);
  }, [assistantOpen, item]);

  return (
    <AppShell
      transitionDuration={0}
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !navbarOpened } }}
      bg="var(--mantine-color-body)"
    >
      <AppShell.Header>
        <Group
          h="100%"
          px={{ base: 'sm', sm: 'md' }}
          gap="sm"
          wrap="nowrap"
          justify="space-between"
          className={classes.header}
        >
          <Group gap="sm" wrap="nowrap" miw={0} className={classes.headerStart}>
            <Burger
              opened={navbarOpened}
              onClick={() => {
                // Both cover the page on a phone, so opening the menu puts the assistant away.
                if (!navbarOpened) closeAssistant();
                navbar.toggle();
              }}
              hiddenFrom="sm"
              size="sm"
              mih={44}
              miw={44}
              aria-label={UI.navToggleBurger.name}
              aria-expanded={navbarOpened}
            />
            <Anchor
              component={Link}
              to={ROUTES.jobs}
              aria-label={UI.navBrandLink.name}
              underline="never"
              className={classes.brand}
              miw={{ base: 44, sm: 'auto' }}
            >
              <ThemeIcon
                size={28}
                radius="xs"
                aria-hidden
                bg="var(--mantine-color-text)"
                c="var(--mantine-color-body)"
              >
                <FilmSlateIcon size={16} />
              </ThemeIcon>
            </Anchor>
            <ChannelSwitcher
              currentChannelId={currentChannelId}
              onSelectChannel={(channelId) => {
                void navigate({ to: channelHrefFor(channelId, pathname) });
              }}
            />
          </Group>
          <Group gap="xs" wrap="nowrap">
            <AskAssistantButton item={item} request={item?.request} />
            <ColorSchemeToggle />
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar
        // Vertical padding only: the rows own the side padding, so their selected and hover
        // colours reach both edges of the sidebar (docs/ui-guide.md §3).
        py="md"
        aria-label="Primary navigation"
        data-testid={TID.appNavbar}
        bg="var(--mantine-color-body)"
        // Below `sm` a closed navbar is translated off-canvas but still painted, so this attribute
        // lets the shell's stylesheet hide it for real (- out of the tab order and the accessibility
        // tree) at mobile widths only; `visibility` carries both, so no extra `inert` is needed and
        // the desktop navbar is untouched (RULE-responsive, REQ-channel-026.S2).
        data-mobile-collapsed={navbarOpened ? undefined : ''}
        className={classes.navbar}
      >
        <Stack gap="xs">
          {/* Each destination carries its Phosphor icon at the guide's `NavLink` size (18px,
              docs/ui-guide.md §5), as in the prototype's rail. Ink and the active tint come from
              the theme's `NavLink.extend` (`theme.module.css` `.navLink`). */}
          <NavLink
            component={Link}
            to={ROUTES.channels}
            // `Link`'s own active state is a prefix match, so `/channels/ch_1/series` would also
            // light Channels. The row states its own current page instead (REQ-series-ui-001.M1).
            activeOptions={{ exact: true }}
            label={UI.navChannelsLink.name}
            leftSection={<FilmSlateIcon size={18} aria-hidden />}
            active={channelsActive}
            onClick={closeOnMobile}
            mih={44}
            aria-current={channelsActive ? 'page' : undefined}
          />
          {/* Series is its own page (phase-2 answer 1): a sidebar row between Channels and Jobs,
              disabled until the header has a channel, with a Tooltip reachable by focus rather
              than hover (REQ-series-ui-001.S3, RULE-explain's one explicit exception). */}
          <SeriesNavRow
            href={seriesHref}
            disabled={seriesDisabled}
            active={seriesActive}
            onNavigate={closeOnMobile}
          />
          <NavLink
            component={Link}
            to={ROUTES.playbook}
            label="Playbook"
            leftSection={<BookOpenIcon size={18} aria-hidden />}
            active={playbookActive}
            onClick={closeOnMobile}
            mih={44}
            aria-current={playbookActive ? 'page' : undefined}
          />
          <NavLink
            component={Link}
            to={ROUTES.jobs}
            label={UI.navJobsLink.name}
            leftSection={<PulseIcon size={18} aria-hidden />}
            active={jobsActive}
            onClick={closeOnMobile}
            mih={44}
            // The link points at `/` but owns every jobs route, so its current-page state is stated
            // here: the router only marks its own exact route, and an owner at `/jobs` or
            // `/jobs/:runId` still needs the shell to say where they are (`RULE-a11y`).
            aria-current={jobsActive ? 'page' : undefined}
          />
          <NavLink
            component={Link}
            to={ROUTES.settings}
            label={UI.settingsNav.name}
            leftSection={<GearIcon size={18} aria-hidden />}
            active={settingsActive}
            onClick={closeOnMobile}
            mih={44}
            aria-current={settingsActive ? 'page' : undefined}
          />
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main c="var(--mantine-color-text)" className={themeClasses.bodyGround}>
        <Container size="lg" px={{ base: 'sm', sm: 'md' }} py={{ base: 'sm', sm: 'md' }}>
          {item !== null && hasAssistantQueries && <ItemProposals item={item} />}
          <Outlet />
        </Container>
      </AppShell.Main>

      <AssistantPanel api={api} threadId="assistant" fieldLabels={item?.fieldLabels} />
    </AppShell>
  );
}
