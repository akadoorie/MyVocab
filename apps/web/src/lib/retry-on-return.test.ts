import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRetryOnReturn } from './retry-on-return';

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

afterEach(() => setVisibility('visible'));

describe('useRetryOnReturn', () => {
  it('while active, tries again once each time the app is back in front or back online', () => {
    const retry = vi.fn();
    renderHook(() => useRetryOnReturn(true, retry));
    setVisibility('hidden');
    expect(retry).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(retry).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('online'));
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('does nothing while inactive, and stops listening once the error is gone', () => {
    const retry = vi.fn();
    const { rerender, unmount } = renderHook(({ active }) => useRetryOnReturn(active, retry), {
      initialProps: { active: false },
    });
    window.dispatchEvent(new Event('online'));
    setVisibility('visible');
    expect(retry).not.toHaveBeenCalled();
    rerender({ active: true });
    rerender({ active: false });
    window.dispatchEvent(new Event('online'));
    expect(retry).not.toHaveBeenCalled();
    rerender({ active: true });
    unmount();
    window.dispatchEvent(new Event('online'));
    expect(retry).not.toHaveBeenCalled();
  });
});
