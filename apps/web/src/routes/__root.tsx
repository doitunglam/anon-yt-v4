import { createRootRoute, Link, Outlet } from '@tanstack/react-router';

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header__inner">
          <Link to="/" className="app-brand">
            All-in-One Studio
          </Link>
          <nav className="app-nav" aria-label="Primary navigation">
            <Link to="/channels" className="app-nav__link">
              Channels
            </Link>
            <Link to="/playbook" className="app-nav__link">
              Playbook
            </Link>
            <Link to="/settings" className="app-nav__link">
              Settings
            </Link>
            <Link to="/" className="app-nav__link">
              Jobs
            </Link>
          </nav>
        </div>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
