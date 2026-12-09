import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { HOME_QUERY_KEY } from '../../lib/session';
import { UNDO_MS } from '../../lib/undo';
import { strings } from '../../strings';

type CardKey = { termId: string; langTarget: string };
const keyOf = (c: CardKey) => `${c.termId}:${c.langTarget}`;

/**
 * Removing saved cards with Undo (D-233). A removed card waits `UNDO_MS` before the server is told,
 * because only a practice can save a card again (FR-L82). Leaving the page, hiding the tab or
 * closing it sends what is waiting. `removed`: shown faded with Undo; `sent`: not shown any more.
 */
export function useRemovals() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [states, setStates] = useState<ReadonlyMap<string, 'removed' | 'sent'>>(new Map());
  const waiting = useRef(new Map<string, { card: CardKey; timer: number }>());

  const mark = useCallback((key: string, state: 'removed' | 'sent' | null) => {
    setStates((prev) => {
      const next = new Map(prev);
      if (state) next.set(key, state);
      else next.delete(key);
      return next;
    });
  }, []);

  const send = useCallback(
    (key: string, keepalive = false) => {
      const entry = waiting.current.get(key);
      if (!entry) return;
      window.clearTimeout(entry.timer);
      waiting.current.delete(key);
      mark(key, 'sent');
      api.removeSaved(entry.card.termId, entry.card.langTarget, keepalive).then(
        () => {
          void queryClient.invalidateQueries({ queryKey: ['saved'] });
          void queryClient.invalidateQueries({ queryKey: ['counts'] });
          void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
        },
        () => {
          // Still saved: the card comes back to its place.
          mark(key, null);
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
    stateOf: (c: CardKey) => states.get(keyOf(c)),
    remove: (c: CardKey) => {
      const key = keyOf(c);
      if (waiting.current.has(key)) return;
      const timer = window.setTimeout(() => sendRef.current(key), UNDO_MS);
      waiting.current.set(key, { card: c, timer });
      mark(key, 'removed');
    },
    undo: (c: CardKey) => {
      const key = keyOf(c);
      const entry = waiting.current.get(key);
      if (!entry) return;
      window.clearTimeout(entry.timer);
      waiting.current.delete(key);
      mark(key, null);
    },
  };
}

/**
 * The keyboard's focus follows the button just pressed: from the bookmark to Undo, which takes its
 * place, and back. Put `ref` on the card's item and call `acted` in both buttons' handlers.
 */
export function useFocusSwap(removed: boolean) {
  const ref = useRef<HTMLLIElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    const buttons = ref.current?.querySelectorAll<HTMLElement>(removed ? '.undo' : '.bookmark');
    // A flip card has a bookmark on each face; the hidden face is inert.
    [...(buttons ?? [])].find((b) => !b.closest('[inert]'))?.focus({ preventScroll: true });
  }, [removed]);
  return {
    ref,
    acted: () => {
      pressed.current = true;
    },
  };
}
