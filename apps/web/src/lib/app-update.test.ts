import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { reloadIfNewVersion } from './app-update';

afterEach(() => vi.restoreAllMocks());

describe('the logo reloads the app when another version is live (D-163)', () => {
  const live = (version: string | null) => vi.spyOn(api, 'version').mockResolvedValue({ version });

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
