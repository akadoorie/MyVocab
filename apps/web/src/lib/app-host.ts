/**
 * The app has one address, APP_URL (apps/api/wrangler.jsonc, read at build time). It also answers
 * on its workers.dev address, where signing in can't work (the sign-in and the API accept only
 * APP_URL's origin). A page opened there (an old link, bookmark or installed app) goes on to the
 * same page at APP_URL. Only workers.dev addresses are sent on, so local servers and tests never are.
 */
export function appHostRedirect(
  here: Location | URL,
  appOrigin: string | undefined,
): string | null {
  if (!appOrigin || here.origin === appOrigin) return null;
  if (!here.hostname.endsWith('.workers.dev')) return null;
  return `${appOrigin}${here.pathname}${here.search}${here.hash}`;
}
