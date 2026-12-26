import { useRouteError } from 'react-router';
import { failureText } from '../lib/daily-limit';
import { useRetryOnReturn } from '../lib/retry-on-return';
import { strings } from '../strings';

const reloadPage = () => window.location.reload();

/**
 * A page that failed while showing (a bug, or a part of the app that didn't download): instead of
 * the router's bare error, "Something went wrong" with Try again, which reloads the page, and the
 * way back to the start. An app on the home screen has no refresh button of its own; coming back
 * to the app or back online also tries again.
 */
export function RouteError() {
  // The daily database limit says when it works again (D-304).
  const error = useRouteError();
  useRetryOnReturn(true, reloadPage);
  return (
    <main
      id="main"
      role="alert"
      className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col items-center justify-center gap-4 px-4 text-center"
    >
      <h1 className="text-2xl font-semibold">{failureText(error, strings.setup.loadFailed)}</h1>
      <button type="button" className="min-h-11 cursor-pointer text-accent" onClick={reloadPage}>
        {strings.setup.retry}
      </button>
      {/* A full load, not a route change: whatever broke starts again from the start page. */}
      <a href="/" className="text-accent">
        {strings.notFound.back}
      </a>
    </main>
  );
}
