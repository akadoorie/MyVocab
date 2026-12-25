import { useEffect } from 'react';

/**
 * While `active` (an error is on screen), try again once each time the app comes back to the front
 * or the device's connection comes back. An app added to the home screen has no refresh, and the
 * usual cause of such an error is a dropped network or a long time in the background. Nothing runs
 * in between: the browser announces both events, so there is no timer and no request until then.
 */
export function useRetryOnReturn(active: boolean, retry: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') retry();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', retry);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', retry);
    };
  }, [active, retry]);
}
