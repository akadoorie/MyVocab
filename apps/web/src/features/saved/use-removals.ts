import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { HOME_QUERY_KEY } from '../../lib/session';
import { UNDO_MS } from '../../lib/undo';
import { strings } from '../../strings';

type CardKey = { termId: string; langTarget: string; text: string };
/** `until`: when Undo stops being possible. */
type Removal = { state: 'removed' | 'sent'; card: CardKey; until: number };
const keyOf = (c: Pick<CardKey, 'termId' | 'langTarget'>) => `${c.termId}:${c.langTarget}`;

/**
 * Removing saved cards with Undo (D-233, D-234). A removed card goes from the list at once, but waits
 * `UNDO_MS` before the server is told, because only a practice can save a card again (FR-L82).
 * Leaving the page, hiding the tab or closing it sends what is waiting. `removed`: can come back;
 * `sent`: can't.
 */
export function useRemovals() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [states, setStates] = useState<ReadonlyMap<string, Removal>>(new Map());
  const waiting = useRef(new Map<string, { card: CardKey; timer: number }>());

  const mark = useCallback((card: CardKey, state: Removal['state'] | null) => {
    setStates((prev) => {
      const next = new Map(prev);
      next.delete(keyOf(card)); // set again below: the last removed stays last
      if (state) next.set(keyOf(card), { state, card, until: Date.now() + UNDO_MS });
      return next;
    });
  }, []);

  const send = useCallback(
    (key: string, keepalive = false) => {
      const entry = waiting.current.get(key);
      if (!entry) return;
      window.clearTimeout(entry.timer);
      waiting.current.delete(key);
      mark(entry.card, 'sent');
      api.removeSaved(entry.card.termId, entry.card.langTarget, keepalive).then(
        () => {
          void queryClient.invalidateQueries({ queryKey: ['saved'] });
          void queryClient.invalidateQueries({ queryKey: ['counts'] });
          void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
        },
        () => {
          // Still saved: the card comes back to its place.
          mark(entry.card, null);
          toast.show({ message: strings.saved.removeFailed });
        },
      );
    },
    [mark, queryClient, toast],
  );

  // The latest `send`, so the page's listeners and its cleanup are set up only once.
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);
  useEffect(() => {
    const entries = waiting.current;
    const sendAll = (keepalive: boolean) => {
      for (const key of [...entries.keys()]) sendRef.current(key, keepalive);
    };
    const onHide = () => sendAll(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') sendAll(true);
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      sendAll(false);
    };
  }, []);

  return {
    stateOf: (c: CardKey) => states.get(keyOf(c))?.state,
    /** The card Undo brings back: the last one removed that still can. */
    latest: [...states.values()].filter((r) => r.state === 'removed').at(-1),
    remove: (c: CardKey) => {
      const key = keyOf(c);
      if (waiting.current.has(key)) return;
      const timer = window.setTimeout(() => sendRef.current(key), UNDO_MS);
      waiting.current.set(key, { card: c, timer });
      mark(c, 'removed');
    },
    undo: (c: CardKey) => {
      const key = keyOf(c);
      const entry = waiting.current.get(key);
      if (!entry) return;
      window.clearTimeout(entry.timer);
      waiting.current.delete(key);
      mark(c, null);
    },
  };
}
