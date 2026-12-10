import type { TermDirection } from '@myvocab/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../../components/Toast';
import { HOME_QUERY_KEY } from '../../lib/session';
import { UNDO_MS } from '../../lib/undo';

type Row = TermDirection & { text: string };
/** Rows removed together, with one Undo. `until`: when Undo stops being possible. */
export type Removal = { id: number; state: 'removed' | 'sent'; rows: Row[]; until: number };
const keyOf = (r: TermDirection) => `${r.termId}:${r.langTarget}`;

type Options = {
  /** Tells the server; `keepalive` when the page hides. */
  send: (marks: TermDirection[], keepalive: boolean) => Promise<unknown>;
  /** The list's query. */
  queryKey: string;
  /** Shown when the server couldn't be told; the rows come back. */
  failed: string;
};

/**
 * Removing rows of a list with Undo: saved cards (D-233, D-234) and known terms returned to practice
 * (D-241). A removed row goes from the list at once, but waits `UNDO_MS` before the server is told:
 * nothing is lost until then. Leaving the page, hiding the tab or closing it sends what is waiting.
 * `removed`: can come back; `sent`: can't.
 */
export function useRemovals({ send: tell, queryKey, failed }: Options) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [removals, setRemovals] = useState<readonly Removal[]>([]);
  const waiting = useRef(new Map<number, { rows: Row[]; timer: number }>());
  const lastId = useRef(0);

  const drop = (id: number) => setRemovals((prev) => prev.filter((r) => r.id !== id));
  /** Takes it from the waiting ones; undefined if it isn't there any more. */
  const take = (id: number) => {
    const entry = waiting.current.get(id);
    if (entry) window.clearTimeout(entry.timer);
    waiting.current.delete(id);
    return entry;
  };
  const send = (id: number, keepalive = false) => {
    const entry = take(id);
    if (!entry) return;
    setRemovals((prev) => prev.map((r) => (r.id === id ? { ...r, state: 'sent' } : r)));
    const marks = entry.rows.map(({ termId, langTarget }) => ({ termId, langTarget }));
    tell(marks, keepalive).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: [queryKey] });
        void queryClient.invalidateQueries({ queryKey: ['counts'] });
        void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
      },
      () => {
        drop(id); // unchanged on the server: the rows come back to their places
        toast.show({ message: failed });
      },
    );
  };

  // The latest `send`, so the timers, the page's listeners and its cleanup are set up only once.
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    const entries = waiting.current;
    const sendAll = (keepalive: boolean) => {
      for (const id of [...entries.keys()]) sendRef.current(id, keepalive);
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

  const states = new Map(removals.flatMap((r) => r.rows.map((row) => [keyOf(row), r.state])));
  return {
    stateOf: (row: TermDirection) => states.get(keyOf(row)),
    /** What Undo brings back: the last removal that still can. */
    latest: removals.filter((r) => r.state === 'removed').at(-1),
    /** How many rows were removed since the page opened, those that can come back too. */
    count: states.size,
    /** Something was removed since the page opened. */
    any: removals.length > 0,
    remove: (rows: Row[]) => {
      const now = rows.filter((row) => !states.has(keyOf(row)));
      if (now.length === 0) return;
      const id = ++lastId.current;
      const timer = window.setTimeout(() => sendRef.current(id), UNDO_MS);
      waiting.current.set(id, { rows: now, timer });
      setRemovals((prev) => [
        ...prev,
        { id, state: 'removed', rows: now, until: Date.now() + UNDO_MS },
      ]);
    },
    undo: (removal: Removal) => {
      if (take(removal.id)) drop(removal.id);
    },
    /** Sends what is waiting now. */
    sendAll: () => {
      for (const id of [...waiting.current.keys()]) send(id);
    },
  };
}
