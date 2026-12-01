import { AppShell, Anchor, Burger, Container, Group, NavLink, Stack } from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import { createRootRoute, Link, Outlet, useRouterState } from '@tanstack/react-router';
import { ColorSchemeToggle } from '../shared/ui/ColorSchemeToggle';
import classes from './__root.module.css';
import { TID, UI } from '../shared/ui/test-ids';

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
              size="md"
              fw={700}
              c="var(--mantine-color-text)"
              underline="never"
              className={classes.brand}
              miw={0}
            >
              {UI.navBrandLink.name}
            </Anchor>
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
          <NavLink
            component={Link}
            to={ROUTES.channels}
            label={UI.navChannelsLink.name}
            active={channelsActive}
            onClick={closeOnMobile}
            c="var(--mantine-color-text)"
            mih={44}
          />
          <NavLink
            component={Link}
            to={ROUTES.jobs}
            label={UI.navJobsLink.name}
            active={jobsActive}
            onClick={closeOnMobile}
            c="var(--mantine-color-text)"
            mih={44}
          />
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main c="var(--mantine-color-text)">
        <Container size="lg" px={{ base: 'sm', sm: 'md' }} py={{ base: 'sm', sm: 'md' }}>
          <Outlet />
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
