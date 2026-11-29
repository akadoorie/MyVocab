import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { HOME_QUERY_KEY, useSession } from '../../lib/session';
import { loadPractice } from './practice-storage';
import { ProgressStore } from './progress-store';

const ProgressContext = createContext<ProgressStore | null>(null);

/** The signed-in learner's practice progress (D-137); null for guests (FR-L55). */
export function useProgress(): ProgressStore | null {
  return useContext(ProgressContext);
}

export function ProgressProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const userId = user?.id ?? null;
  const queryClient = useQueryClient();

  const store = useMemo(
    () =>
      userId === null
        ? null
        : new ProgressStore(
            userId,
            (body, keepalive) => api.practiceProgress(body, keepalive),
            undefined,
            () => {
              // Known and saved cards changed: the counts and the lists are stale.
              void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
              void queryClient.invalidateQueries({ queryKey: ['counts'] });
              void queryClient.invalidateQueries({ queryKey: ['known'] });
              void queryClient.invalidateQueries({ queryKey: ['saved'] });
            },
          ),
    [userId, queryClient],
  );

  useEffect(() => {
    if (!store) return;
    // A practice left unsent by an earlier visit (closed tab, no network) goes now; the practice
    // still in progress (a refresh) waits for its own end (D-137).
    void store.send(false, loadPractice()?.practiceToken ?? undefined);
    // The app hidden (tab switched, phone locked, closed): send what is marked (D-137).
    const sendNow = () => void store.send(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') sendNow();
    };
    window.addEventListener('pagehide', sendNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', sendNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [store]);

  return <ProgressContext.Provider value={store}>{children}</ProgressContext.Provider>;
}
