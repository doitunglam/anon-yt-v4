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
  Title,
} from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { IconActivity, IconMovie } from '@tabler/icons-react';
import { createRootRoute, Link, Outlet, useRouterState } from '@tanstack/react-router';
import { useApi } from '../shared/api';
import { ColorSchemeToggle } from '../shared/ui/theme/ColorSchemeToggle';
import themeClasses from '../shared/ui/theme/theme.module.css';
import classes from './__root.module.css';
import { TID, UI } from '../shared/ui/lib/test-ids';

export const Route = createRootRoute({
  component: RootLayout,
});

/** The routes the shell's two navigation links stand for. */
const ROUTES = {
  channels: '/channels',
  jobs: '/',
} as const;

function RootLayout() {
  const [navbarOpened, navbar] = useDisclosure(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // One nav entry owns a family of routes: `/channels` and every channel under it, and the jobs
  // list (`/`) plus `/jobs` and every job under it are each one destination.
  const channelsActive = pathname.startsWith(ROUTES.channels);
  const jobsActive = pathname === ROUTES.jobs || pathname.startsWith('/jobs');
  const openChannelId = channelIdOf(pathname);
  const { orpc } = useApi();
  const channelQuery = useQuery({
    ...orpc.channels.get.queryOptions({ input: { channelId: openChannelId ?? '' } }),
    enabled: openChannelId !== null,
  });
  const jobId = /^\/jobs\/([^/]+)/.exec(pathname)?.[1];
  const titleSubject = openChannelId
    ? (channelQuery.data?.name ?? openChannelId)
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
                <IconMovie size={16} stroke={1.75} />
              </ThemeIcon>
            </Anchor>
            {openChannelId && channelQuery.data?.name ? (
              <Title order={1} size="lg" lineClamp={1} miw={0}>
                {channelQuery.data.name}
              </Title>
            ) : null}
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
          {/* Each destination carries its Tabler icon at the guide's `NavLink` size (18px,
              docs/ui-guide.md §5), as in the prototype's rail. Ink and the active tint come from
              the theme's `NavLink.extend` (`theme.module.css` `.navLink`). */}
          <NavLink
            component={Link}
            to={ROUTES.channels}
            label={UI.navChannelsLink.name}
            leftSection={<IconMovie size={18} stroke={1.75} aria-hidden />}
            active={channelsActive}
            onClick={closeOnMobile}
            mih={44}
            aria-current={channelsActive ? 'page' : undefined}
          />
          <NavLink
            component={Link}
            to={ROUTES.jobs}
            label={UI.navJobsLink.name}
            leftSection={<IconActivity size={18} stroke={1.75} aria-hidden />}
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

/** The channel id of a `/channels/$channelId` route (or any route under it), else `null`. */
function channelIdOf(pathname: string): string | null {
  const match = /^\/channels\/([^/]+)/.exec(pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}
