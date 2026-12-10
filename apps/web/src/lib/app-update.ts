import { api } from './api';

/** The version deployed now, or null when it isn't known (local) or the check failed (offline). */
async function liveVersion(): Promise<{ ok: boolean; version: string | null }> {
  try {
    return { ok: true, version: (await api.version()).version };
  } catch {
    return { ok: false, version: null };
  }
}

/**
 * The logo (D-163, D-238): when tapped, a different deployed version reloads the app (`reload`: Home,
 * or the page it was tapped on), so whoever keeps it open (the installed app above all) gets the new
 * one. Nothing when the versions match, either is unknown (local), or the check fails (offline).
 * Marks still waiting to be sent go as the page unloads (ProgressProvider's pagehide, D-137).
 */
export async function reloadIfNewVersion(
  pageVersion: string | undefined = import.meta.env.VITE_APP_VERSION,
  reload: () => void = () => window.location.assign('/'),
): Promise<boolean> {
  if (!pageVersion) return false;
  const { version } = await liveVersion();
  if (!version || version === pageVersion) return false;
  reload();
  return true;
}

const CHECKED_ON_KEY = 'myvocab.versionCheckedOn';

/** Today on this device, "2026-12-05". */
export function localDay(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * Once a day, when Home appears (D-171): the first time on a new date on this device, ask which
 * version is live and reload Home if it isn't this page's, before anything is pressed. The day is
 * written down only once the server answered, so a check that failed (offline) is tried again the
 * next time Home appears; written before the reload, so a reload that still brings the old page
 * can't loop.
 */
export async function checkForUpdateDaily({
  pageVersion = import.meta.env.VITE_APP_VERSION,
  today = localDay(),
  reload = () => window.location.reload(),
}: { pageVersion?: string; today?: string; reload?: () => void } = {}): Promise<boolean> {
  if (!pageVersion) return false;
  try {
    if (window.localStorage.getItem(CHECKED_ON_KEY) === today) return false;
  } catch {
    // storage unavailable: check every time Home appears
  }
  const { ok, version } = await liveVersion();
  if (!ok) return false;
  try {
    window.localStorage.setItem(CHECKED_ON_KEY, today);
  } catch {
    // ignore
  }
  if (!version || version === pageVersion) return false;
  reload();
  return true;
}
