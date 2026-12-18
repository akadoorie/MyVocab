import type { AdminLanguage } from '@myvocab/contracts';
import {
  buildCard,
  strategyFor,
  termIssues,
  toLanguageMap,
  unglossedTwins,
  type TermData,
} from '@myvocab/core';
import { adminStrings as s } from '../../../strings-admin';
import { CardLabelsProvider } from '../../practice/card-labels';
import { CardPartProvider, type CardPart } from '../../practice/card-parts';
import type { CardView } from '../../practice/card-view';
import { PreviewSides } from '../editor-shared';
import { useIsDirectionOff } from '../term-parts';
import { keysOnCard } from './term-draft';

/**
 * Where a problem is, in the page's words: "Meaning 2, Hints". `indexOf` turns the meaning's place
 * in the path into its place on the page.
 */
export function placeOf(
  path: string,
  languages: readonly AdminLanguage[],
  indexOf: (i: number) => number = (i) => i,
): string {
  const langName = (code: string) => languages.find((l) => l.code === code)?.name ?? code;
  if (path === 'text') return s.editor.termWord;
  if (path.startsWith('literal')) return s.editor.literal;
  const match = /^meanings\[(\d+)\](?:\.(\w+)(?:\.([^.[\]]+))?)?/.exec(path);
  if (!match) return '';
  const meaning = s.editor.meaning(indexOf(Number(match[1])) + 1);
  const field = {
    hints: s.editor.hints,
    otherSynonyms: s.editor.otherSynonyms,
    glosses: `${langName(match[3] ?? '')} ${s.editor.glossLabel.toLowerCase()}`,
    terms: langName(match[3] ?? ''),
  }[match[2] ?? ''];
  return field ? `${meaning}, ${field}` : meaning;
}

/**
 * The part of the card a field is on: the two kinds of synonyms share one line. The gloss in the
 * term's own language (`own-gloss`, in the meaning's top part) is on the gloss card only (D-293).
 */
function partOf(field: string | null, shown: readonly string[], isGloss: boolean): CardPart | null {
  if (field === 'text' || field === 'literal') return field;
  if (!field) return null;
  const at = field.lastIndexOf(':');
  const i = shown.indexOf(field.slice(0, at));
  const name = field.slice(at + 1);
  if (i < 0) return null;
  if (name === 'own-gloss') return isGloss ? `${i}.gloss` : null;
  if (name === 'terms' || name === 'gloss' || name === 'hints') return `${i}.${name}`;
  return `${i}.synonyms`;
}

/**
 * The card of the chosen language (the language switch, D-293), front and back, as a learner will see it once saved (D-242). The part
 * of the field being edited is outlined; a click on a part goes to its field. Under it, what is
 * worth knowing, only when there is something.
 */
export function CardPanel({
  data,
  languages,
  own,
  target,
  field,
  onField,
}: {
  /** The term as the page has it now (termDataOf). */
  data: TermData;
  languages: AdminLanguage[];
  own: AdminLanguage;
  target: AdminLanguage;
  /** The focused field. */
  field: string | null;
  onField: (field: string) => void;
}) {
  const isOff = useIsDirectionOff();
  const shown = keysOnCard(data, target.code);
  const isGloss = target.code === own.code;
  const card: CardView = {
    ...(shown.length > 0
      ? buildCard(data, target.code)
      : {
          termId: data.id,
          multipleMeanings: false,
          front: { text: data.text },
          back: {
            kind: strategyFor(own.code, target.code).kind,
            meanings: [],
            literal: [],
            literalSameAsTranslation: false,
          },
          extras: [],
        }),
    direction: {
      langSource: own.code,
      langTarget: target.code,
      sourceDir: own.dir,
      targetDir: target.dir,
    },
  };
  const pick = (part: CardPart) => {
    if (part === 'text' || part === 'literal') return onField(part);
    const [i, name] = part.split('.') as [string, string];
    const key = shown[Number(i)];
    if (!key) return;
    const meaning = data.meanings.find((m) => m.meaningId === key)!;
    const onlyOther =
      name === 'synonyms' &&
      meaning.otherSynonyms.length > 0 &&
      !meaning.terms.some((t) => t.lang === own.code);
    const gloss = isGloss ? 'own-gloss' : 'gloss';
    onField(`${key}:${onlyOther ? 'other' : name === 'gloss' ? gloss : name}`);
  };

  /** A meaning's number on the page, from its place on the card. */
  const pageNumber = (i: number) => data.meanings.findIndex((m) => m.meaningId === shown[i]) + 1;
  const notes = [
    ...data.meanings.flatMap((m, i) =>
      shown.includes(m.meaningId) ? [] : [s.editor.notOnCard(i + 1, target.name, isGloss)],
    ),
    // The same translation as another meaning and no gloss: on the back the two read the same (D-291).
    ...unglossedTwins(card.back).map((t) =>
      s.editor.sameTranslationNote(pageNumber(t.index), pageNumber(t.same), target.name),
    ),
    ...termIssues(data, { languages: toLanguageMap(languages), activeCodes: [] })
      // Whether a card is ready is in the language switch, and a meaning missing from it is above.
      .warnings.filter((w) => w.code === 'MIXED_SCRIPT')
      .map((w) => `${placeOf(w.path, languages)}: ${w.message}`),
    ...[own, ...(isGloss ? [] : [target])]
      .filter((l) => !l.isActive)
      .map((l) => s.editor.previewInactiveNote(l.name)),
    ...(isOff(own, target) ? [s.editor.previewOffNote(own.name, target.name)] : []),
  ];
  return (
    <section aria-label={s.editor.preview} className="flex flex-col gap-3">
      <h2 className="sr-only">{s.editor.preview}</h2>
      <CardLabelsProvider languages={languages}>
        <CardPartProvider value={{ lit: partOf(field, shown, isGloss), onPick: pick }}>
          <PreviewSides key={target.code} card={card} quiet />
        </CardPartProvider>
      </CardLabelsProvider>
      {notes.length > 0 && (
        <ul aria-label={s.editor.warnings} className="flex flex-col gap-1 text-sm text-hint">
          {notes.map((note) => (
            <li key={note} className="flex gap-2">
              <span aria-hidden="true">⚠</span>
              {note}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
