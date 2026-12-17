import { describe, expect, it } from 'vitest';
import { meaningWarnings } from '@myvocab/core';
import {
  live,
  alsoAdd,
  backLine,
  canUnmerge,
  cardChanges,
  changesOf,
  deleteEntry,
  draftOf,
  glossConflicts,
  merge,
  moveEntry,
  moveTerm,
  setGloss,
  takeOff,
  termDataAfter,
  unmerge,
} from './resolve-draft';
import { notesOf } from './resolve-notes';
import { group, H1, H2, MA, MB, MC, T1, T2 } from '../../../test/resolve-group';

const texts = (lines: { text: string }[]) => lines.map((l) => l.text.replace(/[⁨⁩]/g, ''));
const bodyTerms = (c: ReturnType<typeof changesOf>, meaningId: string) =>
  c.body.meanings.find((m) => m.meaningId === meaningId)!.terms.map((t) => t.termId);

describe('the Resolve draft (D-288)', () => {
  it('names the meanings A, B, C; nothing changed sends the group as it is', () => {
    const g = group();
    const d = draftOf(g);
    expect(d.meanings.map((m) => m.letter)).toEqual(['A', 'B', 'C']);
    const c = changesOf(d, g);
    expect(c.count).toBe(0);
    expect(c.lines).toEqual([]);
    expect(c.body.termVersions).toEqual({ [T1]: 2, [T2]: 2, [H1]: 2, [H2]: 2 });
  });

  it('moves a term with its lists, and says so', () => {
    const g = group();
    const c = changesOf(moveTerm(draftOf(g), H2, MC, MB), g);
    expect(texts(c.lines)).toEqual(['“מילה-ב” moved from C to B.']);
    expect(bodyTerms(c, MC)).toEqual([T1]);
    expect(c.body.meanings.find((m) => m.meaningId === MB)!.terms[2]).toEqual({
      termId: H2,
      hints: ['רמז-ב'],
      otherSynonyms: [],
    });
  });

  it('to a new meaning, and also-add: lines and the body', () => {
    const g = group();
    let d = moveTerm(draftOf(g), H2, MC, null);
    d = alsoAdd(d, T2, MA);
    const c = changesOf(d, g);
    expect(texts(c.lines)).toEqual([
      '“sample-b” added to A.',
      '“מילה-ב” moved from C to D.',
      'D is a new meaning.',
    ]);
    expect(c.body.meanings.at(-1)).toEqual({
      new: 'new:1',
      glosses: {},
      terms: [{ termId: H2, hints: ['רמז-ב'], otherSynonyms: [] }],
    });
  });

  it('taking a term off deletes its lists there: in red', () => {
    const g = group();
    const c = changesOf(takeOff(draftOf(g), H2, MC), g);
    expect(c.lines).toEqual([
      { text: '“⁨מילה-ב⁩” taken off C: its hint there is deleted.', danger: true },
    ]);
  });

  it('a hint moves to the same term on another meaning, or is deleted', () => {
    const g = group();
    const moved = changesOf(moveEntry(draftOf(g), T1, 'hints', 0, MC, MA), g);
    expect(texts(moved.lines)).toEqual(['Hint “Nothing to bold.” moved from C to A.']);
    expect(moved.body.meanings[0]!.terms[0]!.hints).toEqual([
      'A sample-a here.',
      'Nothing to bold.',
    ]);
    const gone = changesOf(deleteEntry(draftOf(g), T1, 'hints', 0, MC), g);
    expect(gone.lines).toEqual([
      { text: 'Hint “⁨Nothing to bold.⁩” of “⁨sample-a⁩” deleted.', danger: true },
    ]);
  });

  it('merges one meaning into another, asks about a gloss both have, and can be taken back', () => {
    const g = group();
    const d = draftOf(g);
    expect(glossConflicts(d, MC, MB)).toEqual(['he']);
    const merged = merge(d, MC, MB, []);
    const c = changesOf(merged, g);
    expect(texts(c.lines)).toEqual(['C merged into B; C is deleted.']);
    expect(bodyTerms(c, MC)).toEqual([]);
    expect(bodyTerms(c, MB)).toEqual([T2, H1, T1, H2]);
    expect(c.body.meanings.find((m) => m.meaningId === MB)!.glosses).toEqual({ he: 'בד דוגמה' });
    expect(merge(d, MC, MB, ['he']).meanings[1]!.glosses).toEqual({ he: 'פירוש הדוגמה' });

    // A term taken off before the merge is still said.
    const offFirst = changesOf(merge(takeOff(d, H2, MC), MC, MB, []), g);
    expect(texts(offFirst.lines)).toEqual([
      'C merged into B; C is deleted.',
      '“מילה-ב” taken off C: its hint there is deleted.',
    ]);

    expect(canUnmerge(merged, MC)).toBe(true);
    expect(changesOf(unmerge(merged, MC), g).count).toBe(0);
    const edited = setGloss(merged, MB, 'en', 'Now changed');
    expect(canUnmerge(edited, MC)).toBe(false);
    expect(unmerge(edited, MC)).toBe(edited);
  });

  it("each term's data after the save: a moved term keeps its order", () => {
    const g = group();
    // T1 leaves C for B: B takes C's place in its list.
    const after = termDataAfter(moveTerm(draftOf(g), T1, MC, MB), g).get(T1)!;
    expect(after.meanings.map((m) => m.meaningId)).toEqual([MA, MB]);
    expect(after.meanings[1]!.hints).toEqual(['Nothing to bold.']);
  });

  it('the cards that change, before and after', () => {
    const g = group();
    const changes = cardChanges(takeOff(draftOf(g), H1, MA), g, (from) =>
      from === 'en' ? ['he'] : ['en'],
    );
    const t1 = changes.find((c) => c.termId === T1)!;
    expect(backLine(t1.before)).toBe('1. מילה-א  2. מילה-ב');
    // A has nothing in Hebrew any more, so only C is on the card.
    expect(backLine(t1.after)).toBe('מילה-ב');
    // H1 is still a card into English, from its other meaning.
    expect(changes.find((c) => c.termId === H1)?.after).not.toBeNull();
  });
});

describe('the Resolve notes', () => {
  it('alike glosses, a hint without its term, one language, and the same pair twice', () => {
    const g = group();
    const notes = notesOf(draftOf(g));
    expect(notes).toContainEqual({ kind: 'similar', a: MB, b: MC, lang: 'he', words: ['דוגמה'] });
    expect(notes).toContainEqual({ kind: 'hint', key: MC, termId: T1, hint: 'Nothing to bold.' });
    expect(notes).toContainEqual({ kind: 'hint', key: MC, termId: H2, hint: 'רמז-ב' });
    expect(notes.filter((n) => n.kind === 'oneLanguage')).toEqual([]);
    const lonely = takeOff(takeOff(draftOf(g), T1, MC), T2, MB);
    expect(notesOf(lonely)).toContainEqual({ kind: 'oneLanguage', key: MC });
    const pair = alsoAdd(draftOf(g), H1, MC);
    expect(notesOf(pair)).toContainEqual({ kind: 'samePair', a: MA, b: MC, termIds: [T1, H1] });
  });

  it('as the Meanings list: common gloss words don’t count, a “Reviewed” warning isn’t said (D-290)', () => {
    const d = draftOf(group());
    const similar = (n: { kind: string }) => n.kind === 'similar';
    expect(notesOf(d, { common: { he: ['דוגמה'] }, reviewed: [] }).some(similar)).toBe(false);
    // Marked with what it is found from now: not said; with an older fingerprint: said again.
    const found = meaningWarnings(
      live(d).map((m) => ({
        id: m.key,
        glosses: m.glosses,
        terms: m.links.map((l) => ({ termId: l.termId, lang: d.terms[l.termId]!.lang })),
      })),
    )
      .get(MB)!
      .find((w) => w.kind === 'similar')!;
    const marked = (fingerprint: string) => ({
      common: {},
      reviewed: [{ key: found.key, fingerprint }],
    });
    expect(notesOf(d, marked(found.fingerprint)).some(similar)).toBe(false);
    expect(notesOf(d, marked('00000000')).some(similar)).toBe(true);
  });

  it('a merged meaning has no notes', () => {
    const g = group();
    const notes = notesOf(merge(draftOf(g), MC, MB, []));
    expect(notes.some((n) => n.kind === 'similar')).toBe(false);
  });
});
