import type { PracticeProgressRequest, PracticeProgressResponse } from '@myvocab/contracts';

/**
 * A practice's progress (D-137): the Know marks and saves of a signed-in learner stay in this
 * store while they practise. Nothing is sent during a practice; one request carries everything at
 * the summary, on Home → Yes, when the app is hidden (`keepalive`), or at the idle exit.
 *
 * - A safety copy lives in localStorage, keyed by user id, holding term ids, target languages,
 *   rounds and the practice token only (never card text), so marks survive a closed tab: a practice
 *   whose request failed is sent again on the next visit.
 * - The server is idempotent: sending a practice twice is harmless; a practice leaves the store
 *   only after the server confirmed it.
 * - One entry per card (term + target language, D-028): the last Know / Don't know and the last
 *   save / unsave decide.
 */

type Known = { termId: string; langTarget: string; round: number };
type Saved = { termId: string; langTarget: string; saved: boolean };
type Batch = { token: string; known: Known[]; saved: Saved[] };

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type ProgressTransport = (
  body: PracticeProgressRequest,
  keepalive: boolean,
) => Promise<PracticeProgressResponse>;

export const progressStorageKey = (userId: string) => `myvocab.progress.v1.${userId}`;

const sameCard = (a: { termId: string; langTarget: string }, termId: string, langTarget: string) =>
  a.termId === termId && a.langTarget === langTarget;

function isBatch(v: unknown): v is Batch {
  const b = v as Batch;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.token === 'string' &&
    Array.isArray(b.known) &&
    Array.isArray(b.saved)
  );
}

export class ProgressStore {
  private readonly key: string;
  private storage: KeyValueStorage | null;
  private memory: Batch[] = [];
  private sending: Promise<PracticeProgressResponse | null> | null = null;

  constructor(
    userId: string,
    private readonly transport: ProgressTransport,
    storage?: KeyValueStorage | null,
    /** Called with each answer (e.g. to refresh counts and show save results). */
    private readonly onSent?: (result: PracticeProgressResponse) => void,
  ) {
    this.key = progressStorageKey(userId);
    this.storage = storage === undefined ? defaultStorage() : storage;
  }

  /** The practices waiting to be sent (for tests and diagnostics). */
  batches(): Batch[] {
    return this.read();
  }

  /** A new practice: its token; earlier unsent practices stay queued. */
  begin(token: string): void {
    const batches = this.read().filter((b) => b.known.length > 0 || b.saved.length > 0);
    if (!batches.some((b) => b.token === token)) batches.push({ token, known: [], saved: [] });
    this.write(batches);
  }

  /**
   * The whole practice at once, from the practice's own state (marks made before the store existed,
   * e.g. right after a refresh, are kept too). Nothing marked: nothing to send.
   */
  set(token: string, known: Known[], saved: Saved[]): void {
    const others = this.read().filter((b) => b.token !== token);
    this.write(
      known.length > 0 || saved.length > 0 ? [...others, { token, known, saved }] : others,
    );
  }

  /** A Know (FR-L50). */
  know(token: string, termId: string, langTarget: string, round: number): void {
    this.update(token, (b) => {
      b.known = b.known.filter((k) => !sameCard(k, termId, langTarget));
      b.known.push({ termId, langTarget, round });
    });
  }

  /** A Know taken back (Don't know or Know · ask again on a card reached with Back, FR-L29a). */
  unknow(token: string, termId: string, langTarget: string): void {
    this.update(token, (b) => {
      b.known = b.known.filter((k) => !sameCard(k, termId, langTarget));
    });
  }

  /** The bookmark (FR-L80): the last change for a card decides. */
  save(token: string, termId: string, langTarget: string, saved: boolean): void {
    this.update(token, (b) => {
      b.saved = b.saved.filter((s) => !sameCard(s, termId, langTarget));
      b.saved.push({ termId, langTarget, saved });
    });
  }

  /**
   * Sends every queued practice, one request each. Returns the last answer (null when nothing was
   * sent or a send failed). `keepalive` lets the request outlive the page; `skipToken` leaves out
   * the practice still in progress.
   */
  send(keepalive = false, skipToken?: string): Promise<PracticeProgressResponse | null> {
    if (this.sending && !keepalive && !skipToken) return this.sending;
    const run = (async () => {
      let last: PracticeProgressResponse | null = null;
      for (const batch of this.read()) {
        if (batch.token === skipToken) continue;
        if (batch.known.length === 0 && batch.saved.length === 0) {
          this.drop(batch.token);
          continue;
        }
        try {
          last = await this.transport(
            { practiceToken: batch.token, known: batch.known, saved: batch.saved },
            keepalive,
          );
          this.drop(batch.token);
          this.onSent?.(last);
        } catch (error) {
          const status = (error as { status?: unknown } | null)?.status;
          // Refused as invalid: retrying would never succeed. Anything else is kept for later.
          if (status === 400) this.drop(batch.token);
          else return null;
        }
      }
      return last;
    })();
    if (!keepalive && !skipToken) {
      this.sending = run.finally(() => {
        this.sending = null;
      });
      return this.sending;
    }
    return run;
  }

  /** Forgets everything (the account was deleted). */
  clear(): void {
    this.write([]);
  }

  // -------------------------------------------------------------------------------------------

  private update(token: string, change: (b: Batch) => void): void {
    const batches = this.read();
    let batch = batches.find((b) => b.token === token);
    if (!batch) {
      batch = { token, known: [], saved: [] };
      batches.push(batch);
    }
    change(batch);
    this.write(batches);
  }

  private drop(token: string): void {
    this.write(this.read().filter((b) => b.token !== token));
  }

  private read(): Batch[] {
    if (!this.storage)
      return this.memory.map((b) => ({ ...b, known: [...b.known], saved: [...b.saved] }));
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isBatch) : [];
    } catch {
      return this.memory;
    }
  }

  private write(batches: Batch[]): void {
    this.memory = batches;
    if (!this.storage) return;
    try {
      if (batches.length === 0) this.storage.removeItem(this.key);
      else this.storage.setItem(this.key, JSON.stringify(batches));
    } catch {
      // Storage full or blocked: keep the progress in memory for this page.
      this.storage = null;
    }
  }
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
