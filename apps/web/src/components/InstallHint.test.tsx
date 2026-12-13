import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallHint, PRACTICE_DONE_KEY } from './InstallHint';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** A phone (or not), and whether the page runs from the Home Screen. */
function device({ phone = true, installed = false } = {}) {
  vi.stubGlobal(
    'matchMedia',
    (q: string) =>
      ({ matches: q.includes('standalone') ? installed : phone }) as unknown as MediaQueryList,
  );
}

/** Chrome's install offer on Android. */
function offerInstall(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {});
  const e = Object.assign(new Event('beforeinstallprompt'), {
    prompt,
    userChoice: Promise.resolve({ outcome }),
  });
  act(() => {
    window.dispatchEvent(e);
  });
  return prompt;
}

describe('InstallHint (D-265)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(PRACTICE_DONE_KEY, '1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });
  });

  it('Android: Install opens the browser’s own dialog, and accepting hides the hint', async () => {
    device();
    render(<InstallHint />);
    expect(screen.queryByRole('complementary')).toBeNull();
    const prompt = offerInstall();
    expect(screen.getByRole('complementary', { name: 'Add to Home Screen' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    });
    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('iPhone: How? shows the two steps', () => {
    device();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
    render(<InstallHint />);
    const how = screen.getByRole('button', { name: 'How?' });
    expect(how).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(how);
    expect(how).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Choose “Add to Home Screen”')).toBeInTheDocument();
  });

  it('✕ hides it for good', () => {
    device();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
    const { unmount } = render(<InstallHint />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    unmount();
    render(<InstallHint />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it.each([
    ['before the first finished practice', { phone: true, installed: false }, false],
    ['on a computer', { phone: false, installed: false }, true],
    ['when already installed', { phone: true, installed: true }, true],
  ])('not shown %s', (_name, d, practiced) => {
    if (!practiced) localStorage.clear();
    device(d);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
    render(<InstallHint />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
