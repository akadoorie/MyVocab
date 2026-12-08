import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { checkForUpdateDaily, localDay, reloadIfNewVersion } from './app-update';

afterEach(() => vi.restoreAllMocks());

describe('the logo reloads the app when another version is live (D-163)', () => {
  const live = (version: string | null) =>
    vi.spyOn(api, 'version').mockResolvedValue({ version, deployedAt: null });

  it('a different deployed version: reloads', async () => {
    live('1.300');
    const reload = vi.fn();
    expect(await reloadIfNewVersion('1.299', reload)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('the same version, or none deployed (local): stays', async () => {
    const reload = vi.fn();
    live('1.299');
    expect(await reloadIfNewVersion('1.299', reload)).toBe(false);
    live(null);
    expect(await reloadIfNewVersion('1.299', reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('the check fails (offline): stays', async () => {
    vi.spyOn(api, 'version').mockRejectedValue(new TypeError('Failed to fetch'));
    const reload = vi.fn();
    expect(await reloadIfNewVersion('1.299', reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a page without a version: doesn’t even ask', async () => {
    const version = live('1.300');
    expect(await reloadIfNewVersion(undefined, vi.fn())).toBe(false);
    expect(version).not.toHaveBeenCalled();
  });
});

describe('once a day, when Home appears (D-171)', () => {
  const KEY = 'myvocab.versionCheckedOn';
  afterEach(() => window.localStorage.removeItem(KEY));
  const live = (version: string | null) =>
    vi.spyOn(api, 'version').mockResolvedValue({ version, deployedAt: null });

  it('the first time on a new day: asks, and reloads when another version is live', async () => {
    window.localStorage.setItem(KEY, '2026-12-04');
    live('1.300');
    const reload = vi.fn();
    expect(await checkForUpdateDaily({ pageVersion: '1.299', today: '2026-12-05', reload })).toBe(
      true,
    );
    expect(reload).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem(KEY)).toBe('2026-12-05'); // written before the reload
  });

  it('already checked today: doesn’t ask again', async () => {
    window.localStorage.setItem(KEY, '2026-12-05');
    const version = live('1.300');
    expect(
      await checkForUpdateDaily({ pageVersion: '1.299', today: '2026-12-05', reload: vi.fn() }),
    ).toBe(false);
    expect(version).not.toHaveBeenCalled();
  });

  it('the same version: stays, and today counts as checked', async () => {
    live('1.299');
    const reload = vi.fn();
    expect(await checkForUpdateDaily({ pageVersion: '1.299', today: '2026-12-05', reload })).toBe(
      false,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBe('2026-12-05');
  });

  it('offline: stays, and tries again next time', async () => {
    vi.spyOn(api, 'version').mockRejectedValue(new TypeError('Failed to fetch'));
    expect(
      await checkForUpdateDaily({ pageVersion: '1.299', today: '2026-12-05', reload: vi.fn() }),
    ).toBe(false);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('the day is the date on this device', () => {
    expect(localDay(new Date(2026, 0, 7, 23, 59))).toBe('2026-01-07');
  });
});
