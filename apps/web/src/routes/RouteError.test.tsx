import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '../test/render';
import { RouteError } from './RouteError';

afterEach(() => vi.restoreAllMocks());

function Broken(): never {
  throw new Error('boom');
}

describe('RouteError', () => {
  it('a page that fails while showing offers Try again and the way back, not a bare error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderRoutes([{ path: '/', Component: Broken, ErrorBoundary: RouteError }]);
    const alert = await screen.findByRole('alert');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Something went wrong.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the start' })).toHaveAttribute('href', '/');
    expect(alert.textContent).not.toMatch(/boom|refresh/i);
  });
});
