import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes } from '../test/render';
import { Layout } from './Layout';

const routes = [
  {
    path: '/',
    Component: Layout,
    children: [
      { index: true, element: <p>start page</p> },
      { path: 'known', element: <p>known page</p> },
    ],
  },
];

afterEach(() => vi.restoreAllMocks());

describe('Layout', () => {
  it('plays the name animation on each visit to Home only, without changing the name (D-146)', async () => {
    mockFetch({});
    const { router } = renderRoutes(routes, ['/']);
    expect(await screen.findByText('start page')).toBeInTheDocument();
    const name = () => document.querySelector('.logo-name')!;
    expect(name()).toHaveClass('is-playing');
    // "Flip" then "Gloss" in every language, Hebrew (right to left) too.
    expect(name()).toHaveAttribute('dir', 'ltr');
    // The sparkles are decorative: the link still reads "FlipGloss".
    expect(screen.getByRole('link', { name: /^FlipGloss/ })).toBeInTheDocument();
    await router.navigate('/known');
    await waitFor(() => expect(name()).not.toHaveClass('is-playing'));
    const before = name();
    await router.navigate('/');
    await waitFor(() => expect(name()).toHaveClass('is-playing'));
    // A new element for the new visit, so the animation starts again.
    expect(name()).not.toBe(before);
  });

  it('tapped on another page, the logo plays there, again on each tap, and stays on the page (D-238)', async () => {
    mockFetch({});
    const { router } = renderRoutes(routes, ['/known']);
    expect(await screen.findByText('known page')).toBeInTheDocument();
    const name = () => document.querySelector('.logo-name')!;
    const logo = screen.getByRole('link', { name: /^FlipGloss/ });
    expect(name()).not.toHaveClass('is-playing');
    fireEvent.click(logo);
    expect(name()).toHaveClass('is-playing');
    const first = name();
    fireEvent.click(logo);
    expect(name()).toHaveClass('is-playing');
    expect(name()).not.toBe(first);
    expect(router.state.location.pathname).toBe('/known');
  });

  it('without the house, the logo goes Home (D-238)', async () => {
    mockFetch({});
    const { router } = renderRoutes(routes, ['/known']);
    expect(await screen.findByText('known page')).toBeInTheDocument();
    screen.getByRole('link', { name: 'Home' }).style.display = 'none';
    fireEvent.click(screen.getByRole('link', { name: /^FlipGloss/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('offers a Home link on every page except the start page', async () => {
    mockFetch({});
    const { router } = renderRoutes(routes, ['/known']);
    expect(await screen.findByText('known page')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Home/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(screen.getByText('start page')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Home/ })).not.toBeInTheDocument();
  });

  it('has the sound and language switches on every page (D-236)', async () => {
    mockFetch({});
    const { router } = renderRoutes(routes, ['/']);
    for (const path of ['/', '/known']) {
      await router.navigate(path);
      await waitFor(() => expect(router.state.location.pathname).toBe(path));
      expect(screen.getByTestId('sound-switch')).toBeInTheDocument();
      expect(screen.getByTestId('language-switch')).toBeInTheDocument();
    }
  });

  // The avatar sits at the right in every language (D-123, D-236), so the menu anchors to the
  // physical right.
  it.each(['/', '/known'])('anchors the account menu on %s to the right', async (path) => {
    mockFetch({});
    renderRoutes(routes, [path]);
    const button = await screen.findByRole('button', { name: 'Account menu' });
    fireEvent.click(button);
    const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
    expect(panel).toHaveClass('right-0');
    expect(panel).not.toHaveClass('end-0');
  });
});
