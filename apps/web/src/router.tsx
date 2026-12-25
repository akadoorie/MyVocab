import { createBrowserRouter, Link, Navigate } from 'react-router';
import { AccountPage } from './features/account/AccountPage';
import { KnownPage } from './features/known/KnownPage';
import { PracticePage } from './features/practice/PracticePage';
import { SavedPage } from './features/saved/SavedPage';
import { Landing } from './routes/Landing';
import { Layout } from './routes/Layout';
import { Licenses } from './routes/Licenses';
import { Privacy } from './routes/Privacy';
import { RouteError } from './routes/RouteError';
import { strings } from './strings';

function NotFound() {
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-4 px-4"
    >
      <h1 className="text-2xl font-semibold">{strings.notFound.title}</h1>
      <Link to="/" className="text-accent">
        {strings.notFound.back}
      </Link>
    </main>
  );
}

export const routes = [
  {
    path: '/',
    Component: Layout,
    // A page that fails while showing gets Try again and the way back, not the router's bare error.
    ErrorBoundary: RouteError,
    children: [
      { index: true, Component: Landing },
      { path: 'known', Component: KnownPage },
      { path: 'saved', Component: SavedPage },
      { path: 'account', Component: AccountPage },
      { path: 'privacy', Component: Privacy },
      { path: 'licenses', Component: Licenses },
      { path: '*', Component: NotFound },
    ],
  },
  { path: '/practice', Component: PracticePage, ErrorBoundary: RouteError },
  // Cloudflare Access returns here after its code when Home's quick-term panel found its session
  // expired (admin-api.ts): back to Home with the panel open.
  { path: '/admin/back-to-quick-term', element: <Navigate to="/?quickTerm=open" replace /> },
  // The same from a practice, where an admin fixes a card (D-281): back to the practice, which
  // carries on from where it was.
  { path: '/admin/back-to-practice', element: <Navigate to="/practice" replace /> },
  {
    // The admin bundle is lazy-loaded: learners never download it (PRD §7).
    path: '/admin/*',
    ErrorBoundary: RouteError,
    lazy: async () => ({ Component: (await import('./features/admin/AdminApp')).AdminApp }),
  },
];

export function createRouter() {
  return createBrowserRouter(routes);
}
