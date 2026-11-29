import type { PracticeProgressRequest } from '@myvocab/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ProgressStore, progressStorageKey } from './progress-store';

// Synthetic ids only.
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

const ok = { known: 0, unknown: 0, saved: [], savedLimit: 300 };
const knowA = { termId: A, langTarget: 'he', round: 1 };
const knowB = { termId: B, langTarget: 'he', round: 2 };

function recording(storage = memoryStorage()) {
  const sent: PracticeProgressRequest[] = [];
  const store = new ProgressStore('u1', async (body) => (sent.push(body), ok), storage);
  return { store, sent, storage };
}

describe('ProgressStore (D-137)', () => {
  it('keeps a practice’s marks and saves until one send carries them all', async () => {
    const { store, sent } = recording();
    store.set('t1', [knowA, knowB], []);
    store.set('t1', [knowA], [{ termId: A, langTarget: 'he', saved: true }]); // B taken back
    expect(sent).toEqual([]); // nothing during the practice
    await store.send();
    expect(sent).toEqual([
      {
        practiceToken: 't1',
        known: [knowA],
        unknown: [],
        saved: [{ termId: A, langTarget: 'he', saved: true }],
      },
    ]);
    await store.send();
    expect(sent).toHaveLength(1); // nothing left to send
  });

  it('after a send mid-practice (app hidden), sends only what changed since, and undoes taken-back marks and reverted saves', async () => {
    const { store, sent } = recording();
    store.set('t1', [knowA, knowB], [{ termId: A, langTarget: 'he', saved: true }]);
    await store.send(true); // the app was hidden
    // Back in the practice: B changed to Don't know, A's save reverted, B saved.
    store.set('t1', [knowA], [{ termId: B, langTarget: 'he', saved: true }]);
    await store.send(); // the summary
    expect(sent[1]).toEqual({
      practiceToken: 't1',
      known: [],
      unknown: [{ termId: B, langTarget: 'he' }],
      saved: [
        { termId: B, langTarget: 'he', saved: true },
        { termId: A, langTarget: 'he', saved: false },
      ],
    });
    // Marked again after being taken back: sent again.
    store.set('t1', [knowA, knowB], [{ termId: B, langTarget: 'he', saved: true }]);
    await store.send();
    expect(sent[2]).toMatchObject({ known: [knowB], unknown: [], saved: [] });
  });

  it('a refused save is not retried on every visit', async () => {
    const storage = memoryStorage();
    const refused = new ProgressStore(
      'u1',
      async (body) => ({
        ...ok,
        saved: body.saved.map((s) => ({ ...s, result: 'limit' as const })),
      }),
      storage,
    );
    refused.set('t1', [], [{ termId: A, langTarget: 'he', saved: true }]);
    await refused.send();
    const { store, sent } = recording(storage);
    await store.send();
    expect(sent).toEqual([]);
  });

  it('keeps the safety copy when a send fails, and sends it on the next visit', async () => {
    const storage = memoryStorage();
    const first = new ProgressStore(
      'u1',
      async () => {
        throw Object.assign(new Error('offline'), { status: 0 });
      },
      storage,
    );
    first.set('t1', [knowA], []);
    expect(await first.send()).toBeNull();
    expect(storage.data.has(progressStorageKey('u1'))).toBe(true);

    const { store, sent } = recording(storage);
    await store.send();
    expect(sent.map((b) => b.practiceToken)).toEqual(['t1']);
  });

  it('drops a practice the server refuses as invalid; keeps it when signed out', async () => {
    const refuse = (status: number) => async () => {
      throw Object.assign(new Error('no'), { status });
    };
    const storage = memoryStorage();
    const invalid = new ProgressStore('u1', refuse(400), storage);
    invalid.set('t1', [knowA], []);
    await invalid.send();
    expect(invalid.batches()).toEqual([]);

    const signedOut = new ProgressStore('u1', refuse(401), storage);
    signedOut.set('t2', [knowA], []);
    await signedOut.send();
    expect(signedOut.batches()).toHaveLength(1);
  });

  it('sends earlier unsent practices too, one request each, and reports each answer', async () => {
    const onSent = vi.fn();
    const sent: string[] = [];
    const storage = memoryStorage();
    const offline = new ProgressStore(
      'u1',
      async () => {
        throw Object.assign(new Error('offline'), { status: 0 });
      },
      storage,
    );
    offline.set('t1', [knowA], []);
    await offline.send(); // fails: t1 stays for the next visit
    const store = new ProgressStore(
      'u1',
      async (body) => (sent.push(body.practiceToken), ok),
      storage,
      onSent,
    );
    store.set('t2', [], [{ termId: B, langTarget: 'en', saved: true }]);
    await store.send();
    expect(sent).toEqual(['t1', 't2']);
    expect(onSent).toHaveBeenCalledTimes(2);
  });

  it('a practice with nothing marked sends nothing; a finished practice is forgotten when the next one starts', async () => {
    const transport = vi.fn(async () => ok);
    const store = new ProgressStore('u1', transport, memoryStorage());
    store.set('t1', [], []);
    await store.send();
    expect(transport).not.toHaveBeenCalled();
    store.set('t1', [knowA], []);
    await store.send();
    expect(store.batches().map((b) => b.token)).toEqual(['t1']); // kept: still in progress
    store.set('t2', [], []);
    expect(store.batches()).toEqual([]);
  });
});
