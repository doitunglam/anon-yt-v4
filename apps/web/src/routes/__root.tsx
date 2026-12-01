import { useEffect, useState } from 'react';
import { AppShell, Anchor, Burger, Container, Group, NavLink, Stack } from '@mantine/core';
import { createRootRoute, Link, Outlet, useRouterState } from '@tanstack/react-router';
import { ColorSchemeToggle } from '../shared/ui/ColorSchemeToggle';
import classes from './__root.module.css';
import { TID, UI } from '../shared/ui/test-ids';

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  const [opened, setOpened] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const channelsActive = pathname.startsWith('/channels');
  const jobsActive = pathname === '/' || pathname.startsWith('/jobs');

  const closeOnMobile = () => setOpened(false);

  // `Escape` closes the mobile drawer and the burger keeps focus, like any Mantine layer
  // (docs/ui-guide.md §6 Accessibility). A document listener covers the case where focus is on the
  // page behind the drawer.
  useEffect(() => {
    if (!opened) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpened(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [opened]);

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      bg="var(--mantine-color-body)"
    >
      <AppShell.Header>
        <Group h="100%" px="md" gap="sm" wrap="nowrap" justify="space-between">
          <Group gap="sm" wrap="nowrap" miw={0}>
            <Burger
              opened={opened}
              onClick={() => setOpened((current) => !current)}
              hiddenFrom="sm"
              size="sm"
              mih={44}
              miw={44}
              aria-label={UI.navToggleBurger.name}
              aria-expanded={opened}
            />
            <Anchor
              component={Link}
              to="/"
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
        data-mobile-collapsed={opened ? undefined : ''}
        className={classes.navbar}
      >
        <Stack gap={4}>
          <NavLink
            component={Link}
            to="/channels"
            label={UI.navChannelsLink.name}
            active={channelsActive}
            onClick={closeOnMobile}
            c="var(--mantine-color-text)"
            mih={44}
          />
          <NavLink
            component={Link}
            to="/"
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
