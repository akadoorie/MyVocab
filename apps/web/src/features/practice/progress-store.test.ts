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

const ok = { known: 0, saved: [], savedLimit: 300 };

describe('ProgressStore (D-137)', () => {
  it('keeps a practice’s marks and saves until one send carries them all', async () => {
    const sent: PracticeProgressRequest[] = [];
    const store = new ProgressStore('u1', async (body) => (sent.push(body), ok), memoryStorage());
    store.begin('t1');
    store.know('t1', A, 'he', 1);
    store.know('t1', B, 'he', 2);
    store.unknow('t1', B, 'he'); // changed to Don't know on a card reached with Back
    store.save('t1', A, 'he', true);
    store.save('t1', A, 'he', false);
    store.save('t1', A, 'he', true); // the last change decides
    expect(sent).toEqual([]); // nothing during the practice
    await store.send();
    expect(sent).toEqual([
      {
        practiceToken: 't1',
        known: [{ termId: A, langTarget: 'he', round: 1 }],
        saved: [{ termId: A, langTarget: 'he', saved: true }],
      },
    ]);
    expect(store.batches()).toEqual([]);
    await store.send();
    expect(sent).toHaveLength(1); // nothing left to send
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
    first.begin('t1');
    first.know('t1', A, 'he', 1);
    expect(await first.send()).toBeNull();
    expect(storage.data.has(progressStorageKey('u1'))).toBe(true);

    const sent: PracticeProgressRequest[] = [];
    const later = new ProgressStore('u1', async (body) => (sent.push(body), ok), storage);
    await later.send();
    expect(sent.map((b) => b.practiceToken)).toEqual(['t1']);
    expect(storage.data.has(progressStorageKey('u1'))).toBe(false);
  });

  it('drops a practice the server refuses as invalid; keeps it when signed out', async () => {
    const refuse = (status: number) => async () => {
      throw Object.assign(new Error('no'), { status });
    };
    const storage = memoryStorage();
    const invalid = new ProgressStore('u1', refuse(400), storage);
    invalid.begin('t1');
    invalid.know('t1', A, 'he', 1);
    await invalid.send();
    expect(invalid.batches()).toEqual([]);

    const signedOut = new ProgressStore('u1', refuse(401), storage);
    signedOut.begin('t2');
    signedOut.know('t2', A, 'he', 1);
    await signedOut.send();
    expect(signedOut.batches()).toHaveLength(1);
  });

  it('sends earlier unsent practices too, one request each, and reports each answer', async () => {
    const onSent = vi.fn();
    const sent: string[] = [];
    const store = new ProgressStore(
      'u1',
      async (body) => (sent.push(body.practiceToken), ok),
      memoryStorage(),
      onSent,
    );
    store.begin('t1');
    store.know('t1', A, 'he', 1);
    store.begin('t2');
    store.save('t2', B, 'en', true);
    await store.send();
    expect(sent).toEqual(['t1', 't2']);
    expect(onSent).toHaveBeenCalledTimes(2);
  });

  it('a practice with nothing marked sends nothing', async () => {
    const transport = vi.fn(async () => ok);
    const store = new ProgressStore('u1', transport, memoryStorage());
    store.begin('t1');
    await store.send();
    expect(transport).not.toHaveBeenCalled();
  });
});
