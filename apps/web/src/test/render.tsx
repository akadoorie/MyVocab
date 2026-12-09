import type { SessionUser } from '@myvocab/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { HomeCardLabels } from '../features/practice/card-labels';
import { homeFor } from './fixtures';

export const TEST_USER: SessionUser = {
  id: 'u1',
  name: 'Test Learner',
  email: 'learner@example.test',
  image: null,
  role: 'user',
  isOwner: false,
};

type Handler = (init: RequestInit | undefined, url: string) => Response | Promise<Response>;

/**
 * Mocks `fetch` for /api: `routes` maps "METHOD /path" (path without the query string) to a
 * handler. /api/home (the settings and the session) has a default for `user`.
 */
export function mockFetch(
  routes: Record<string, Handler>,
  user: SessionUser | null | (() => SessionUser | null) = TEST_USER,
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`;
    const handler = routes[key];
    if (handler) return handler(init, url);
    if (key === 'GET /api/home')
      return Response.json(homeFor(typeof user === 'function' ? user() : user));
    return Response.json({ error: { code: 'NOT_FOUND', message: key } }, { status: 404 });
  });
}

export function renderRoutes(
  routes: RouteObject[],
  initialEntries = ['/'],
  wrap?: (n: ReactNode) => ReactNode,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(routes, { initialEntries });
  // As in main.tsx: the card labels come from the home data (D-229).
  const tree = (
    <ToastProvider>
      <HomeCardLabels>
        <RouterProvider router={router} />
      </HomeCardLabels>
    </ToastProvider>
  );
  render(<QueryClientProvider client={client}>{wrap ? wrap(tree) : tree}</QueryClientProvider>);
  return { router, client };
}
