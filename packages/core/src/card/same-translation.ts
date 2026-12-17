import type { ReadyCard } from './types';

/**
 * Meanings on a translation card's back that read the same (D-291): the same translations, in the
 * same order ("mouse" → "עכבר" for the animal and for the device).
 */
const sameText = (a: readonly string[], b: readonly string[]) =>
  a.length > 0 && a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * Where a translation is shown once for neighbouring meanings (D-291): runs of two or more meanings
 * side by side with the same translations, each with its gloss to tell them apart. By index on the
 * back; a meaning outside any run is shown as before. Without a gloss on each, a run isn't one: the
 * translation shows on each, and the editor says which gloss is missing (`unglossedTwins`).
 */
export function sharedTranslationRuns(back: ReadyCard['back']): number[][] {
  if (back.kind !== 'translation') return [];
  const runs: number[][] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length > 1) runs.push(run);
    run = [];
  };
  back.meanings.forEach((m, i) => {
    const prev = back.meanings[i - 1];
    const joins =
      run.length > 0 &&
      prev &&
      sameText(prev.translations, m.translations) &&
      m.gloss &&
      prev.gloss;
    if (!joins) close();
    if (m.translations.length > 0 && m.gloss) run.push(i);
  });
  close();
  return runs;
}

/**
 * Meanings without a gloss whose translations are the same as another meaning's on this card
 * (D-291): on the back the two read the same, with nothing to tell them apart. Each with the first
 * other meaning it reads the same as; by index on the back.
 */
export function unglossedTwins(back: ReadyCard['back']): { index: number; same: number }[] {
  if (back.kind !== 'translation') return [];
  return back.meanings.flatMap((m, i) => {
    if (m.gloss) return [];
    const same = back.meanings.findIndex(
      (o, j) => j !== i && sameText(o.translations, m.translations),
    );
    return same < 0 ? [] : [{ index: i, same }];
  });
}
