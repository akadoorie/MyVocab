import { createPractice } from '@myvocab/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeCard, termIdOf } from '../../test/fixtures';
import { clearPractice, loadPractice, savePractice, type StoredPractice } from './practice-storage';

beforeEach(() => window.sessionStorage.clear());

const practice = (over: Partial<StoredPractice> = {}): StoredPractice => ({
  cards: [makeCard(1), makeCard(2)],
  state: createPractice([termIdOf(1), termIdOf(2)], 3),
  practiceToken: 'test-token',
  savingEnabled: true,
  saves: { [termIdOf(1)]: true },
  selection: { sourceLang: 'en', targetLang: 'he', topicId: null, size: 10, saved: true },
  isGuest: false,
  ...over,
});

describe('practice storage', () => {
  it('saves and resumes a practice, with its token and bookmarks', () => {
    savePractice(practice());
    expect(loadPractice()).toMatchObject({
      practiceToken: 'test-token',
      saves: { [termIdOf(1)]: true },
      selection: { saved: true },
    });
    clearPractice();
    expect(loadPractice()).toBeNull();
  });

  it('drops a practice whose cards don’t match its order', () => {
    savePractice(practice({ state: createPractice([termIdOf(9)], 3) }));
    expect(loadPractice()).toBeNull();
  });

  it('converts a practice saved before "explanation" became "gloss" (D-142)', () => {
    const old = practice();
    const raw = JSON.parse(JSON.stringify(old)) as {
      cards: { back: { kind: string; meanings: Record<string, unknown>[] } }[];
    };
    raw.cards[0]!.back.kind = 'explanation';
    raw.cards[0]!.back.meanings = [{ translations: [], explanation: 'A synthetic gloss' }];
    raw.cards[1]!.back.meanings = [{ translations: ['מילה-2'], explanation: null }];
    window.sessionStorage.setItem('myvocab.practice.v2', JSON.stringify(raw));
    const loaded = loadPractice();
    expect(loaded?.cards[0]?.back).toMatchObject({
      kind: 'gloss',
      meanings: [{ translations: [], gloss: 'A synthetic gloss' }],
    });
    expect(loaded?.cards[1]?.back.meanings).toEqual([{ translations: ['מילה-2'], gloss: null }]);
    expect(loaded?.practiceToken).toBe('test-token');
  });

  it('drops a practice saved by the version before terms and meanings (v1)', () => {
    window.sessionStorage.setItem(
      'myvocab.practice.v1',
      JSON.stringify({ cards: [{ itemId: 1 }], state: createPractice([1], 3) }),
    );
    expect(loadPractice()).toBeNull();
  });
});
