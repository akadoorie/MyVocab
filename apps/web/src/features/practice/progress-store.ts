import type { PracticeProgressRequest, PracticeProgressResponse } from '@myvocab/contracts';

/**
 * A practice's progress (D-137): the Know marks and saves of a signed-in learner stay in this
 * store while they practise. Nothing is sent during a practice; one request carries everything at
 * the summary, on Home → Yes, when the app is hidden (`keepalive`), or at the idle exit.
 *
 * - The page hands over the practice's whole state each time it changes (`set`): its Know marks,
 *   and its saves that differ from how the cards arrived.
 * - The store also remembers what the server already confirmed for each practice, so a send carries
 *   only the difference. When the app was hidden mid-practice and the learner then takes a Know
 *   back, or reverts a save, the next send undoes it on the server (FR-L53).
 * - A safety copy lives in localStorage, keyed by user id, holding term ids, target languages,
 *   rounds and the practice token only (never card text), so marks survive a closed tab: a practice
 *   whose request failed is sent again on the next visit.
 * - The server is idempotent: sending a practice twice is harmless.
 */

type Card = { termId: string; langTarget: string };
type Known = Card & { round: number };
type Saved = Card & { saved: boolean };
type Batch = {
  token: string;
  /** The practice's Know marks now. */
  known: Known[];
  /** The practice's saves that differ from how the cards arrived, now. */
  saved: Saved[];
  /** What the server confirmed for this practice: its marks and its saves that differ from arrival. */
  sent?: { known: Card[]; saved: Saved[] };
};
type Pending = Pick<PracticeProgressRequest, 'known' | 'saved'> & { unknown: Card[] };

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type ProgressTransport = (
  body: PracticeProgressRequest,
  keepalive: boolean,
) => Promise<PracticeProgressResponse>;

export const progressStorageKey = (userId: string) => `myvocab.progress.v1.${userId}`;

const cardKey = (c: Card) => `${c.termId}:${c.langTarget}`;

function isBatch(v: unknown): v is Batch {
  const b = v as Batch;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.token === 'string' &&
    Array.isArray(b.known) &&
    Array.isArray(b.saved) &&
    (b.sent === undefined || (Array.isArray(b.sent.known) && Array.isArray(b.sent.saved)))
  );
}

/** What the server still lacks for a practice. */
export function pendingOf(batch: Batch): Pending {
  const sentKnown = new Set((batch.sent?.known ?? []).map(cardKey));
  const nowKnown = new Set(batch.known.map(cardKey));
  const sentSaved = new Map((batch.sent?.saved ?? []).map((s) => [cardKey(s), s.saved]));
  const nowSaved = new Map(batch.saved.map((s) => [cardKey(s), s]));
  return {
    known: batch.known.filter((k) => !sentKnown.has(cardKey(k))),
    unknown: (batch.sent?.known ?? [])
      .filter((k) => !nowKnown.has(cardKey(k)))
      .map(({ termId, langTarget }) => ({ termId, langTarget })),
    saved: [
      ...batch.saved.filter((s) => sentSaved.get(cardKey(s)) !== s.saved),
      // Sent as changed, now back to how the card arrived: the opposite of what was sent.
      ...(batch.sent?.saved ?? [])
        .filter((s) => !nowSaved.has(cardKey(s)))
        .map((s) => ({ termId: s.termId, langTarget: s.langTarget, saved: !s.saved })),
    ],
  };
}

const isEmpty = (p: Pending) => p.known.length + p.unknown.length + p.saved.length === 0;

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

  /** The practices in the store (for tests and diagnostics). */
  batches(): Batch[] {
    return this.read();
  }

  /**
   * The whole practice at once, from the practice's own state (marks made before the store existed,
   * e.g. right after a refresh, are kept too). Other practices with nothing left to send are
   * forgotten: the page drives one practice at a time.
   */
  set(token: string, known: Known[], saved: Saved[]): void {
    const current = this.read();
    const sent = current.find((b) => b.token === token)?.sent;
    const others = current.filter((b) => b.token !== token && !isEmpty(pendingOf(b)));
    const batch: Batch = sent ? { token, known, saved, sent } : { token, known, saved };
    this.write(isEmpty(pendingOf(batch)) && !sent ? others : [...others, batch]);
  }

  /**
   * Sends what each practice still lacks, one request each. Returns the last answer (null when
   * nothing was sent or a send failed). `keepalive` lets the request outlive the page; `skipToken`
   * leaves out the practice still in progress.
   */
  send(keepalive = false, skipToken?: string): Promise<PracticeProgressResponse | null> {
    if (this.sending && !keepalive && !skipToken) return this.sending;
    const run = (async () => {
      let last: PracticeProgressResponse | null = null;
      for (const batch of this.read()) {
        if (batch.token === skipToken) continue;
        const pending = pendingOf(batch);
        if (isEmpty(pending)) continue;
        try {
          last = await this.transport({ practiceToken: batch.token, ...pending }, keepalive);
          this.confirm(batch, pending);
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

  /** Records what the server now holds for a practice (the batch may have changed meanwhile). */
  private confirm(sentBatch: Batch, pending: Pending): void {
    const batches = this.read();
    const batch = batches.find((b) => b.token === sentBatch.token);
    if (!batch) return;
    const gone = new Set(pending.unknown.map(cardKey));
    const known = new Map(
      (batch.sent?.known ?? []).filter((k) => !gone.has(cardKey(k))).map((k) => [cardKey(k), k]),
    );
    for (const k of pending.known)
      known.set(cardKey(k), { termId: k.termId, langTarget: k.langTarget });
    // Each sent save flips that card between "as it arrived" and "changed". One the server refused
    // (paused, limit, daily cap) counts as settled too: the learner was told, and retrying it on
    // every visit would only repeat the refusal.
    const saved = new Map((batch.sent?.saved ?? []).map((s) => [cardKey(s), s]));
    for (const s of pending.saved) {
      if (saved.has(cardKey(s))) saved.delete(cardKey(s));
      else saved.set(cardKey(s), s);
    }
    batch.sent = { known: [...known.values()], saved: [...saved.values()] };
    this.write(batches);
  }

  private drop(token: string): void {
    this.write(this.read().filter((b) => b.token !== token));
  }

  private read(): Batch[] {
    if (!this.storage) return structuredClone(this.memory);
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isBatch) : [];
    } catch {
      return structuredClone(this.memory);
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
