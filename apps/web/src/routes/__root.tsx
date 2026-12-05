import { useEffect } from 'react';
import {
  AppShell,
  Anchor,
  Burger,
  Container,
  Group,
  NavLink,
  Stack,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import { PulseIcon, FilmSlateIcon, ListDashesIcon } from '@phosphor-icons/react';
import { createRootRoute, Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { ColorSchemeToggle } from '../shared/ui/theme/ColorSchemeToggle';
import themeClasses from '../shared/ui/theme/theme.module.css';
import {
  ChannelSwitcher,
  channelHrefFor,
  channelIdOf,
  isSeriesRoute,
  useCurrentChannel,
} from '../features/shell';
import classes from './__root.module.css';
import { TID, UI } from '../shared/ui/lib/test-ids';

export const Route = createRootRoute({
  component: RootLayout,
});

/** The routes the shell's three navigation links stand for. */
const ROUTES = {
  channels: '/channels',
  series: '/channels/$channelId/series',
  jobs: '/',
} as const;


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
  const jobsActive = pathname === ROUTES.jobs || pathname.startsWith('/jobs');
  // D15: the switcher is the header's identity control on every route. Its rules live in the shell
  // feature so phase 2's Series sidebar row reads the same "current channel" (`useCurrentChannel`).
  const { currentChannelId, currentChannel } = useCurrentChannel();
  const routeChannelId = channelIdOf(pathname);
  const jobId = /^\/jobs\/([^/]+)/.exec(pathname)?.[1];
  const titleSubject = routeChannelId
    ? (currentChannel?.name ?? routeChannelId)
    : jobId
      ? decodeURIComponent(jobId)
      : channelsActive
        ? 'Channels'
        : 'Jobs';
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

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !navbarOpened } }}
      bg="var(--mantine-color-body)"
    >
      <AppShell.Header>
        <Group h="100%" px="md" gap="sm" wrap="nowrap" justify="space-between">
          <Group gap="sm" wrap="nowrap" miw={0}>
            <Burger
              opened={navbarOpened}
              onClick={navbar.toggle}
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
          <ColorSchemeToggle />
        </Group>
      </AppShell.Header>

      <AppShell.Navbar
        p="md"
        data-testid={TID.appNavbar}
        bg="var(--mantine-color-body)"
        // Below `sm` a closed navbar is translated off-canvas but still painted, so this attribute
        // lets the shell's stylesheet hide it for real (- out of the tab order and the accessibility
        // tree) at mobile widths only; `visibility` carries both, so no extra `inert` is needed and
        // the desktop navbar is untouched (RULE-responsive, REQ-channel-026.S2).
        data-mobile-collapsed={navbarOpened ? undefined : ''}
        className={classes.navbar}
      >
        <Stack gap={4}>
          {/* Each destination carries its Phosphor icon at the guide's `NavLink` size (18px,
              docs/ui-guide.md §5), as in the prototype's rail. Ink and the active tint come from
              the theme's `NavLink.extend` (`theme.module.css` `.navLink`). */}
          <NavLink
            component={Link}
            to={ROUTES.channels}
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
          <Tooltip
            label={UI.seriesNavNoChannel.name}
            openDelay={0}
            disabled={!seriesDisabled}
            position="right"
            events={{ hover: true, focus: true, touch: true }}
            transitionProps={{ duration: 0 }}
          >
            <NavLink
              component={Link}
              to={seriesHref}
              // A disabled link must stay focusable: `aria-disabled` announces it, and the click
              // handler is the only thing the router's own `disabled` prop would have suppressed.
              aria-disabled={seriesDisabled ? 'true' : undefined}
              aria-current={seriesActive ? 'page' : undefined}
              label={UI.seriesNav.name}
              leftSection={<ListDashesIcon size={18} aria-hidden />}
              active={seriesActive}
              onClick={(event) => {
                if (seriesDisabled) {
                  event.preventDefault();
                  return;
                }
                closeOnMobile();
              }}
              mih={44}
              style={seriesDisabled ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
            />
          </Tooltip>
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
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main c="var(--mantine-color-text)" className={themeClasses.bodyGround}>
        <Container size="lg" px={{ base: 'sm', sm: 'md' }} py={{ base: 'sm', sm: 'md' }}>
          <Outlet />
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
