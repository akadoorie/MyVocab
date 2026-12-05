import { api } from './api';

/**
 * The logo (D-163): after it takes the user Home, a different deployed version reloads the app, so
 * whoever keeps it open (the installed app above all) gets the new one. Nothing when the versions
 * match, either is unknown (local), or the check fails (offline): the usual move to Home stands.
 * Marks still waiting to be sent go as the page unloads (ProgressProvider's pagehide, D-137).
 */
export async function reloadIfNewVersion(
  pageVersion: string | undefined = import.meta.env.VITE_APP_VERSION,
  reload: () => void = () => window.location.assign('/'),
): Promise<boolean> {
  if (!pageVersion) return false;
  try {
    const { version } = await api.version();
    if (!version || version === pageVersion) return false;
  } catch {
    return false;
  }
  reload();
  return true;
}
