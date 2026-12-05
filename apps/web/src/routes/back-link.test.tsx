import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { activateLocale } from '../strings';
import { he } from '../strings.he';
import { mockFetch } from '../test/render';
import { Layout } from './Layout';
import { Licenses } from './Licenses';
import { Privacy } from './Privacy';

afterEach(() => {
  vi.restoreAllMocks();
  activateLocale('en');
});

const Start = () => <h1>start page</h1>;

function renderApp(path: string) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        Component: Layout,
        children: [
          { index: true, Component: Start },
          { path: 'privacy', Component: Privacy },
          { path: 'licenses', Component: Licenses },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('"← Back to" on a page opened by a link (D-157)', () => {
  it('Privacy from the footer on Home: "Back to Home", which returns there', async () => {
    mockFetch({}, null);
    renderApp('/');
    fireEvent.click(await screen.findByRole('link', { name: 'Privacy' }));
    const back = await screen.findByRole('button', { name: 'Back to Home' });
    fireEvent.click(back);
    expect(await screen.findByRole('heading', { name: 'start page' })).toBeVisible();
  });

  it('Privacy opened directly: no way back to offer', async () => {
    mockFetch({}, null);
    renderApp('/privacy');
    expect(await screen.findByRole('heading', { level: 1 })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
  });

  it('in Hebrew: "חזרה לדף הבית"', async () => {
    activateLocale('he');
    mockFetch({}, null);
    renderApp('/');
    fireEvent.click(await screen.findByRole('link', { name: he.nav.privacy }));
    expect(await screen.findByRole('button', { name: 'חזרה לדף הבית' })).toBeVisible();
  });
});

describe('Licenses: an app page with the way back (D-160)', () => {
  it('from the footer on Home: the text of the file, and "Back to Home", which returns there', async () => {
    mockFetch(
      { 'GET /third-party-licenses.txt': () => new Response('Synthetic licence text') },
      null,
    );
    renderApp('/');
    fireEvent.click(await screen.findByRole('link', { name: 'Licenses' }));
    expect(await screen.findByRole('heading', { name: 'Licenses', level: 1 })).toBeVisible();
    const text = await screen.findByText('Synthetic licence text');
    expect(text).toHaveAttribute('dir', 'ltr');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Home' }));
    expect(await screen.findByRole('heading', { name: 'start page' })).toBeVisible();
  });

  it('the file not loading: says so, with Try again', async () => {
    mockFetch({ 'GET /third-party-licenses.txt': () => new Response('', { status: 500 }) }, null);
    renderApp('/licenses');
    expect(await screen.findByText('Couldn’t load the licenses.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
