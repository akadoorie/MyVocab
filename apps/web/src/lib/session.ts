import type { HomeResponse, SessionUser } from '@myvocab/contracts';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from './api';

export type { SessionUser };

export type SessionState = {
  user: SessionUser | null;
  isGuest: boolean;
  loading: boolean;
  /** The lookup failed (no user known): learner pages carry on as a guest; the admin says so. */
  error?: unknown;
};

/**
 * One request for the home page and the session (PRD §12.1): `GET /api/home` carries the signed-in
 * user with the settings, languages, topics and counts, so every page shares it.
 */
export const HOME_QUERY_KEY = ['home'] as const;
/** Kept for the places that refresh the session (sign-in, sign-out, account deletion). */
export const ME_QUERY_KEY = HOME_QUERY_KEY;
export const homeQuery = {
  queryKey: HOME_QUERY_KEY,
  queryFn: () => api.home(),
  staleTime: 60_000,
} as const;

/** The home data (settings, languages, topics, the default direction's counts, the user). */
export function useHome(options: { refetchOnMount?: boolean | 'always' } = {}) {
  return useQuery({ ...homeQuery, ...options });
}

/** The signed-in user from the home data. A failed lookup counts as a guest. */
export function useSession(): SessionState {
  const home = useQuery({ ...homeQuery, select: (h: HomeResponse) => h.user });
  const user = home.data ?? null;
  return {
    user,
    isGuest: user === null,
    loading: home.isPending,
    ...(home.isError ? { error: home.error } : {}),
  };
}

/** After signing out or deleting the account: show the guest view at once, then refresh. */
export function markSignedOut(queryClient: QueryClient): void {
  queryClient.setQueryData<HomeResponse>(HOME_QUERY_KEY, (h) => (h ? { ...h, user: null } : h));
  void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
}

/** Where to come back after signing in: the current page, except the practice screen. */
function returnPath(): string {
  const { pathname } = window.location;
  return pathname.startsWith('/practice') ? '/' : pathname;
}

/** Starts Google sign-in through Better Auth (PRD §13.1): the server answers with Google's URL. */
export function startGoogleSignIn(): void {
  api
    .signInSocial({
      provider: 'google',
      callbackURL: returnPath(),
      errorCallbackURL: '/?signin=error',
    })
    .then((res) => window.location.assign(res.url))
    .catch(() => window.location.assign('/?signin=error'));
}
